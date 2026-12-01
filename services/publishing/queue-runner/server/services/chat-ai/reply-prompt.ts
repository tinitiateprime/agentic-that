// Social Manager inbox → "Suggest replies": what the connected AI app is
// asked, and how its answer is read. The person picks one, edits it and sends.

export type ReplyIdeasInput = {
  platform: string;
  comment: string;
  authorName?: string;
  /** The post the comment is on (its caption or title), when known. */
  postText?: string;
  brandName?: string;
  businessDetails?: string;
  /** The company's saved replies, as examples of its tone. */
  examples?: string[];
  count?: number;
};

const LABELS: Record<string, string> = { youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X" };
// X counts characters; the others just read better short.
const LENGTH: Record<string, string> = {
  x: "under 240 characters",
  instagram: "one or two short sentences",
  facebook: "one to three short sentences",
  youtube: "one to three short sentences",
  linkedin: "two to four sentences, warm and professional",
};

const clean = (value: string | undefined, limit: number) => String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);

export function replyIdeasPrompt(input: ReplyIdeasInput) {
  const count = Math.max(1, Math.min(input.count ?? 3, 4));
  const app = LABELS[input.platform] || input.platform;
  const who = clean(input.brandName, 80);
  const lines = [
    `You reply to comments for ${who ? `the brand "${who}"` : "a brand"} on ${app}.`,
    clean(input.businessDetails, 400) ? `About the business: ${clean(input.businessDetails, 400)}` : "",
    clean(input.postText, 600) ? `The post: "${clean(input.postText, 600)}"` : "",
    `The comment${clean(input.authorName, 80) ? ` from ${clean(input.authorName, 80)}` : ""}: "${clean(input.comment, 1500)}"`,
    "",
    `Write ${count} different replies the brand could post under this comment.`,
    `- Each reply: ${LENGTH[input.platform] || "one to three short sentences"}, natural and friendly, in the comment's language.`,
    "- Answer what they actually said or asked. If they ask for help, offer it and invite them to message the brand.",
    "- Don't invent prices, dates, links, phone numbers or promises. No hashtags. At most one emoji.",
    "- Make the replies clearly different: for example one short thank-you, one helpful answer, one that invites a conversation.",
  ];
  const examples = (input.examples || []).map((example) => clean(example, 300)).filter(Boolean).slice(0, 5);
  if (examples.length) lines.push("", "The brand's saved replies, to match their tone (don't copy them):", ...examples.map((example) => `• ${example}`));
  lines.push("", "Answer with only the replies, in exactly this format:", ...Array.from({ length: count }, (_, index) => `REPLY ${index + 1}: <the reply>`));
  return lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
}

/** The replies from the AI's answer, cleaned; at most `count`. */
export function parseReplyIdeas(answer: string, count = 3): string[] {
  const text = String(answer || "").replace(/\r/g, "");
  const found: string[] = [];
  const pattern = /REPLY\s*(\d)\s*[:.)-]\s*([\s\S]*?)(?=\n\s*\**\s*REPLY\s*\d\s*[:.)-]|$)/gi;
  for (const match of text.matchAll(pattern)) {
    const reply = match[2]
      .replace(/^\s*\**\s*/, "")
      .replace(/\s*\**\s*$/, "")
      .replace(/^["“”']+|["“”']+$/g, "")
      .replace(/\s*\n+\s*/g, " ")
      .trim();
    if (reply && !found.includes(reply)) found.push(reply);
  }
  return found.slice(0, Math.max(1, Math.min(count, 4)));
}
