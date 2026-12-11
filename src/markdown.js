export function stripMarkdown(markdown) {
  return String(markdown || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_~\-|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function splitBlocks(markdown) {
  const blocks = [];
  let current = [];
  let inFence = false;

  const flush = () => {
    const block = current.join("\n").trim();
    if (block) blocks.push(block);
    current = [];
  };

  for (const line of String(markdown || "").split(/\r?\n/)) {
    if (/^```/.test(line.trim())) inFence = !inFence;
    if (!inFence && !line.trim()) {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

// Protocol code-node convention: a literal code sample is a fenced Markdown
// block. Keep the source text untouched so projections can label, highlight,
// copy, or otherwise render it without guessing from prose.
export function extractFencedCodeBlocks(markdown) {
  const text = String(markdown || "");
  const blocks = [];
  const pattern = /^```([A-Za-z0-9_+.-]*)[^\S\r\n]*\r?\n([\s\S]*?)^```[^\S\r\n]*$/gm;
  for (const match of text.matchAll(pattern)) {
    blocks.push({
      language: match[1] || "",
      code: match[2].replace(/\r?\n$/, ""),
      start: match.index,
      end: match.index + match[0].length
    });
  }
  return blocks;
}

export function markdownProtectedRanges(markdown) {
  const ranges = [];
  const text = String(markdown || "");
  const patterns = [
    /```[\s\S]*?```/g,
    /`[^`]*`/g,
    /!\[[^\]]*\]\([^)]*\)/g,
    /\[[^\]]+\]\([^)]*\)/g,
    /\{\{<\s*xana\s+[^>]*>\}\}/g
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      ranges.push([match.index, match.index + match[0].length]);
    }
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

export function positionInRanges(index, ranges) {
  return ranges.some(([start, end]) => index >= start && index < end);
}

export function lineColumnFor(text, index) {
  const prefix = String(text || "").slice(0, index);
  const lines = prefix.split(/\n/);
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}
