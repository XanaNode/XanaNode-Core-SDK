import fs from "node:fs";
import path from "node:path";

function trashRoot(rootDir) {
  return path.resolve(rootDir, ".xananode", "trash", "nodes");
}

function safeRelativePath(value) {
  const relative = String(value || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!relative || relative.split("/").includes("..")) throw new Error("Invalid trash path.");
  return relative;
}

function listFiles(root, directory = root) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filePath = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(root, filePath) : [{
      path: path.relative(root, filePath).replace(/\\/g, "/"),
      size: fs.statSync(filePath).size,
      archived_at: fs.statSync(filePath).mtime.toISOString()
    }];
  });
}

export function listTrashedNodes(rootDir) {
  const root = trashRoot(rootDir);
  return listFiles(root).sort((left, right) => right.archived_at.localeCompare(left.archived_at));
}

export function restoreTrashedNode(rootDir, archivePath) {
  const relative = safeRelativePath(archivePath);
  const trash = trashRoot(rootDir);
  const sourcePath = path.resolve(trash, relative);
  const destinationPath = path.resolve(rootDir, relative);
  if (!sourcePath.startsWith(trash) || !fs.existsSync(sourcePath)) throw new Error("Archived node was not found.");
  if (!destinationPath.startsWith(path.resolve(rootDir))) throw new Error("Invalid restore destination.");
  if (fs.existsSync(destinationPath)) throw new Error("Cannot restore: an active node already exists at that path.");
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  fs.renameSync(sourcePath, destinationPath);
  return { restored_file: relative };
}

export function emptyNodeTrash(rootDir) {
  const root = trashRoot(rootDir);
  const removed = listTrashedNodes(rootDir);
  if (fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
  return { removed };
}