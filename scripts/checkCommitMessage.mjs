import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const maxSubjectLength = 72;
const maxLooseBodyLines = 4;
const subjectPattern = /^(feat|fix|refactor|chore|test|docs|perf|build|ci|style): [^A-Z\s]/;
const mergeSubjectPattern = /^Merge branch '/;
const revertSubjectPattern = /^Revert "/;
// A ticket branch is a project key and a ticket number, such as jrm-138.
const ticketBranchPattern = /^([a-z]+)-(\d+)$/;
const ticketMergePattern = /^Merge branch '([a-z]+)-(\d+)'/;
const emDash = "—";

const messageFile = process.argv[2];
const lines = readFileSync(messageFile, "utf8")
  .split("\n")
  .filter(line => !line.startsWith("#"));
const subject = lines[0] ?? "";
const bodyLines = lines.slice(1).filter(line => line.trim() !== "");

// Git writes a revert's whole message itself, so it is not checked.
if (revertSubjectPattern.test(subject)) {
  process.exit(0);
}

const problems = [];

if (!mergeSubjectPattern.test(subject)) {
  if (!subjectPattern.test(subject)) {
    problems.push('Write the subject as "<type>: <lowercase summary>". The types are feat, fix, refactor, chore, test, docs, perf, build, ci and style.');
  }
  if (subject.length > maxSubjectLength) {
    problems.push(`The subject is ${subject.length} characters. Shorten it to ${maxSubjectLength} or fewer.`);
  }
}

// A merge names its ticket in the subject. Any other commit takes it from the branch it is on.
const currentBranch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
const ticketMatch = subject.match(ticketMergePattern) ?? currentBranch.match(ticketBranchPattern);

if (ticketMatch) {
  const ticketReference = `${ticketMatch[1].toUpperCase()}-${ticketMatch[2]}`;
  const ticketURL = `https://issues.jamesmddoyle.com/projects/${ticketMatch[1].toUpperCase()}/tickets/${ticketMatch[2]}`;
  const hasTicketLine = bodyLines[0]?.startsWith(`${ticketReference} - `) && bodyLines[0].length > `${ticketReference} - `.length;
  const hasTicketURL = bodyLines[1] === ticketURL;

  if (bodyLines.length !== 2 || !hasTicketLine || !hasTicketURL) {
    problems.push(`This commit belongs to ticket ${ticketReference}. Make the body these two lines and nothing else:\n  ${ticketReference} - <the ticket's title>\n  ${ticketURL}`);
  }
} else if (bodyLines.length > maxLooseBodyLines) {
  problems.push(`The body is ${bodyLines.length} lines. Keep it to ${maxLooseBodyLines} or fewer. Detail belongs in the ticket or the code.`);
}

if (lines.join("\n").includes(emDash)) {
  problems.push("Remove the em dash. Use a full stop, a colon or brackets.");
}

if (problems.length > 0) {
  console.error("Commit message rejected:");
  for (const problem of problems) {
    console.error(`- ${problem}`);
  }
  process.exit(1);
}
