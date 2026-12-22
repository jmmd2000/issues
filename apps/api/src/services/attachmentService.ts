import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "../db";
import { attachments, tickets } from "../db/schema";
import { getEnv } from "../lib/env";
import { processFile, processImage, type ProcessedFile, type ProcessedImage } from "../lib/images";
import { readAttachment, writeAttachment } from "../lib/storage";
import type { Attachment, AttachmentRow } from "../lib/types";
import { ActivityService } from "./activityService";

const MAX_ATTACHMENTS_PER_TICKET = 10;

function caps() {
  const env = getEnv();
  return {
    maxImageBytes: env.MAX_IMAGE_BYTES,
    maxFileBytes: env.MAX_FILE_BYTES,
    maxImageOutputBytes: env.MAX_IMAGE_OUTPUT_BYTES,
    maxUploadsBytes: env.MAX_UPLOADS_BYTES,
  };
}

type UploaderRow = { id: string; name: string; avatarURL: string | null };
type RowWithUploader = AttachmentRow & { uploader: UploaderRow };

function shape(row: RowWithUploader): Attachment {
  return {
    id: row.id,
    ticketID: row.ticketID,
    commentID: row.commentID,
    uploaderID: row.uploaderID,
    filename: row.filename,
    storageKey: row.storageKey,
    contentHash: row.contentHash,
    sizeBytes: row.sizeBytes,
    width: row.width,
    height: row.height,
    mimeType: row.mimeType,
    isImage: row.isImage,
    createdAt: row.createdAt.toISOString(),
    url: `/uploads/${row.storageKey}`,
    uploader: row.uploader,
  };
}

/** The largest attachment `readTextForTicket` reads. */
export const TEXT_READ_MAX_BYTES = 1024 * 1024;

export class AttachmentService {
  /**
   * Lists every attachment for a ticket in upload order, with the uploader
   * joined for the avatar/name surface in the UI.
   */
  static async listForTicket(ticketID: string): Promise<Attachment[]> {
    const rows = await db.query.attachments.findMany({
      where: eq(attachments.ticketID, ticketID),
      orderBy: [asc(attachments.createdAt)],
      with: { uploader: { columns: { id: true, name: true, avatarURL: true } } },
    });
    return rows.map(shape);
  }

  /**
   * Reads an attachment on a ticket as text, such as a log, JSON, CSV or Markdown file.
   * A file counts as text when it is valid UTF-8 with no NUL bytes, whatever its MIME type says.
   * @param attachmentID The attachment's ID
   * @param ticketID The ticket it must belong to
   * @returns The file name, MIME type and text
   * @throws HTTPException 404 when the ticket has no such attachment
   * @throws HTTPException 400 when the file is an image, is over 1 MB or is not text
   */
  static async readTextForTicket(attachmentID: string, ticketID: string): Promise<{ filename: string; mimeType: string; text: string }> {
    const [row] = await db
      .select({ filename: attachments.filename, storageKey: attachments.storageKey, mimeType: attachments.mimeType, sizeBytes: attachments.sizeBytes, isImage: attachments.isImage })
      .from(attachments)
      .where(and(eq(attachments.id, attachmentID), eq(attachments.ticketID, ticketID)))
      .limit(1);
    if (!row) throw new HTTPException(404, { message: "Attachment not found." });
    if (row.isImage) throw new HTTPException(400, { message: `${row.filename} is an image, not a text file.` });
    if (row.sizeBytes > TEXT_READ_MAX_BYTES) throw new HTTPException(400, { message: `${row.filename} is over 1 MB, so it can't be read here.` });

    const bytes = await readAttachment(row.storageKey);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new HTTPException(400, { message: `${row.filename} is not a text file.` });
    }
    if (text.includes("\0")) throw new HTTPException(400, { message: `${row.filename} is not a text file.` });
    return { filename: row.filename, mimeType: row.mimeType, text };
  }

  /**
   * Validates, processes, deduplicates, and stores an upload for a ticket.
   * Image bytes go through sharp + WebP. Non-image bytes are stored as-is
   * after extension-allow-list validation. Per-ticket count, per-file size,
   * and total-storage quotas are all enforced. The activity row is written on
   * the same transaction so audit log and content commit atomically.
   * @param input.keyID The key the write came through. Leave it out for the web app.
   */
  static async uploadForTicket(input: { ticketID: string; uploaderID: string; filename: string; mimeType: string; bytes: Buffer; keyID?: string }): Promise<Attachment> {
    const { ticketID, uploaderID, filename, mimeType, bytes, keyID } = input;
    const limits = caps();

    let processed: ProcessedImage | ProcessedFile;
    let isImage: boolean;
    let width: number | null = null;
    let height: number | null = null;

    if (mimeType.startsWith("image/")) {
      if (bytes.length > limits.maxImageBytes) {
        throw new HTTPException(413, { message: `Image exceeds raw limit of ${formatBytes(limits.maxImageBytes)}.` });
      }
      const image = await processImage(bytes);
      if (image.sizeBytes > limits.maxImageOutputBytes) {
        throw new HTTPException(413, { message: `Processed image still exceeds ${formatBytes(limits.maxImageOutputBytes)} after resizing.` });
      }
      processed = image;
      isImage = true;
      width = image.width;
      height = image.height;
    } else {
      if (bytes.length > limits.maxFileBytes) {
        throw new HTTPException(413, { message: `File exceeds limit of ${formatBytes(limits.maxFileBytes)}.` });
      }
      processed = processFile(bytes, filename);
      isImage = false;
    }

    const storageKey = `${processed.contentHash}${processed.extension}`;

    return await db.transaction(async tx => {
      const [{ value: existingCount }] = await tx.select({ value: count() }).from(attachments).where(eq(attachments.ticketID, ticketID));
      if (existingCount >= MAX_ATTACHMENTS_PER_TICKET) {
        throw new HTTPException(409, { message: `A ticket can have at most ${MAX_ATTACHMENTS_PER_TICKET} attachments.` });
      }

      const dedupHit = await tx.query.attachments.findFirst({
        where: eq(attachments.contentHash, processed.contentHash),
      });

      if (!dedupHit) {
        // Quota check only for new bytes; dedup hits are already counted.
        const [{ total }] = await tx.select({ total: sql<number>`coalesce(sum(${attachments.sizeBytes}), 0)::bigint` }).from(attachments);
        if (Number(total) + processed.sizeBytes > limits.maxUploadsBytes) {
          throw new HTTPException(507, {
            message: `Storage quota reached: ${formatBytes(limits.maxUploadsBytes)} total. Sweep old attachments or raise MAX_UPLOADS_BYTES.`,
          });
        }
        await writeAttachment(storageKey, processed.bytes);
      }

      const [inserted] = await tx
        .insert(attachments)
        .values({
          ticketID,
          uploaderID,
          filename,
          storageKey,
          contentHash: processed.contentHash,
          sizeBytes: processed.sizeBytes,
          width,
          height,
          mimeType: processed.mimeType,
          isImage,
        })
        .returning();

      const uploader = await tx.query.users.findFirst({
        where: (user, { eq }) => eq(user.id, uploaderID),
        columns: { id: true, name: true, avatarURL: true },
      });
      // FK on attachments.uploader_id guarantees the user exists at this point.
      if (!uploader) throw new HTTPException(500, { message: "Uploader not found." });
      await ActivityService.logAttachment(tx, { userID: uploaderID, ticketID, kind: "added", attachment: inserted, keyID });

      return shape({ ...inserted, uploader });
    });
  }

  /**
   * Hard-deletes an attachment row. Only the original uploader can delete; any
   * other member receives 403. The on-disk file is left for the sweep script -
   * that avoids races where two concurrent deletes both try to unlink. Returns
   * 404 if the row's ticket isn't in the requested project.
   */
  static async delete(attachmentID: string, projectID: string, requestingUserID: string): Promise<void> {
    await db.transaction(async tx => {
      const row = await tx.query.attachments.findFirst({
        where: eq(attachments.id, attachmentID),
        with: {
          ticket: { columns: { id: true, projectID: true } },
        },
      });

      if (!row || !row.ticket) throw new HTTPException(404, { message: `Attachment ${attachmentID} not found.` });
      if (row.ticket.projectID !== projectID) {
        throw new HTTPException(404, { message: `Attachment ${attachmentID} not found.` });
      }
      if (row.uploaderID !== requestingUserID) {
        throw new HTTPException(403, { message: "Only the uploader can delete this attachment." });
      }

      await tx.delete(attachments).where(eq(attachments.id, attachmentID));
      await ActivityService.logAttachment(tx, { userID: requestingUserID, ticketID: row.ticket.id, kind: "removed", attachment: { id: row.id, filename: row.filename } });
    });
  }

  /**
   * Returns visibility info for an attachment surfaced via /uploads/:storageKey.
   * Used by the route to decide whether to gate by session or serve openly.
   * Tickets in the trash do not count, so a file is reachable only while a live
   * ticket holds it. Restoring the ticket makes the file reachable again.
   */
  static async resolveAccess(storageKey: string): Promise<{ found: boolean; isPublic: boolean; projectIDs: string[]; mimeType: string; filename: string; isImage: boolean } | null> {
    const rows = await db
      .select({
        mimeType: attachments.mimeType,
        filename: attachments.filename,
        isImage: attachments.isImage,
        ticketProjectID: tickets.projectID,
        ticketVisibility: tickets.visibility,
        projectVisibility: sql<string>`(select visibility from projects where id = ${tickets.projectID})`,
      })
      .from(attachments)
      .innerJoin(tickets, eq(attachments.ticketID, tickets.id))
      .where(and(eq(attachments.storageKey, storageKey), isNull(tickets.deletedAt)));

    if (rows.length === 0) return null;

    const isPublic = rows.some(row => row.ticketVisibility === "public" && row.projectVisibility === "public");
    return {
      found: true,
      isPublic,
      projectIDs: [...new Set(rows.map(row => row.ticketProjectID))],
      mimeType: rows[0].mimeType,
      filename: rows[0].filename,
      isImage: rows[0].isImage,
    };
  }
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1)} KB`;
  return `${bytes} B`;
}
