export function splitProseJson(text: string): { prose: string; jsonText: string } {
  const marker = text.indexOf("\n---");
  if (marker === -1) {
    return { prose: "", jsonText: stripFence(text) };
  }
  return {
    prose: text.slice(0, marker).trim(),
    jsonText: stripFence(text.slice(marker + 4)),
  };
}

function stripFence(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
}

export function parseJsonObject(text: string): unknown {
  const { jsonText } = splitProseJson(text);
  return JSON.parse(jsonText);
}
