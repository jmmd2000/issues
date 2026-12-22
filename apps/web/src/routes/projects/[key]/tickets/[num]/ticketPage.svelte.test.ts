import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "vitest-browser-svelte";
import type { ProjectDetail, TicketDetail } from "@issues/api";
import { makeHomeProject, makeMember, makeStatus } from "$lib/test-utils/fixtures";

vi.mock("$lib/api/client", async () => {
  const { createMockClient } = await import("$lib/test-utils/mockClient");
  const client = createMockClient();
  return { client, createClient: () => client };
});

vi.mock("$app/navigation", () => ({
  goto: vi.fn().mockResolvedValue(undefined),
  invalidateAll: vi.fn().mockResolvedValue(undefined),
}));

import { client } from "$lib/api/client";
import TicketPage from "./+page.svelte";

const user = { id: "u-1", name: "Ada", email: "ada@example.com", avatarURL: null, createdAt: "2026-01-01T00:00:00.000Z" };
const status = makeStatus();
const project: ProjectDetail = { ...makeHomeProject(), statuses: [status], labels: [], members: [makeMember()] };

function makeTicket(number: number): TicketDetail {
  return {
    id: `ticket-${number}`,
    projectID: project.id,
    number,
    title: `Title ${number}`,
    description: `Description ${number}`,
    descriptionSearch: null,
    statusID: status.id,
    priority: "medium",
    position: "a0",
    parentTicketID: null,
    reporterID: user.id,
    assigneeID: null,
    completedAt: null,
    deletedAt: null,
    createdAt: "2026-05-01T10:00:00.000Z",
    updatedAt: "2026-05-01T10:00:00.000Z",
    visibility: "public",
    status,
    labels: [],
    reporter: { id: user.id, name: user.name, avatarURL: null },
    assignee: null,
    parent: null,
    children: [],
  };
}

function propsFor(number: number) {
  return { data: { user, project, ticket: makeTicket(number), comments: [], activity: [], links: [], attachments: [] }, params: { key: project.key, num: String(number) } };
}

describe("Ticket page, moving from one ticket to another", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("closes an open description edit and saves only the new ticket's text", async () => {
    const screen = await render(TicketPage, { props: propsFor(1) });
    await screen.getByRole("button", { name: "Edit", exact: true }).click();
    await screen.getByRole("textbox").first().fill("Draft for ticket 1");

    await screen.rerender(propsFor(2));
    await expect.element(screen.getByText("Description 2")).toBeVisible();

    await screen.getByRole("button", { name: "Edit", exact: true }).click();
    await expect.element(screen.getByRole("textbox").first()).toHaveValue("Description 2");
    await screen.getByRole("button", { name: "Save", exact: true }).click();
    expect(vi.mocked(client.api.projects[":key"].tickets[":num"].$patch)).toHaveBeenCalledExactlyOnceWith({
      param: { key: project.key, num: "2" },
      json: { description: "Description 2" },
    });
  });

  it("closes an open title edit and writes its text to neither ticket", async () => {
    const screen = await render(TicketPage, { props: propsFor(1) });
    await screen.getByText("Title 1", { exact: true }).click();
    await screen.getByRole("textbox").first().fill("Draft title for ticket 1");

    await screen.rerender(propsFor(2));
    await expect.element(screen.getByRole("heading", { name: "Title 2" })).toBeVisible();
    expect(vi.mocked(client.api.projects[":key"].tickets[":num"].$patch)).not.toHaveBeenCalled();
  });

  it("starts with an empty comment", async () => {
    const screen = await render(TicketPage, { props: propsFor(1) });
    const comment = screen.getByPlaceholder("Add a comment");
    await comment.fill("Comment for ticket 1");

    await screen.rerender(propsFor(2));
    await expect.element(comment).toHaveValue("");
  });
});
