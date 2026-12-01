import fs from "node:fs";
import path from "node:path";

/**
 * Single-writer serialized mirror that writes `main` branch Skill markdown files
 * atomically (temp file + rename) when SYNC_MAIN_SKILLS_TO_DISK=true.
 * Runs strictly outside SQLite transactions.
 */
export class MainSkillDiskMirror {
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly targetDir: string) {}

  enqueueSync(skills: Record<string, string>): Promise<void> {
    const snapshotCopy = { ...skills };
    this.chain = this.chain
      .then(() => this.syncNow(snapshotCopy))
      .catch((err) => {
        console.error("[MainSkillDiskMirror] Failed syncing main skills to disk:", err);
      });
    return this.chain;
  }

  private async syncNow(skills: Record<string, string>): Promise<void> {
    fs.mkdirSync(this.targetDir, { recursive: true });
    const desiredFiles = new Set(Object.keys(skills));

    for (const [fileName, content] of Object.entries(skills)) {
      if (!fileName.endsWith(".md") || fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) {
        continue;
      }
      const finalPath = path.join(this.targetDir, fileName);
      const tmpPath = path.join(this.targetDir, `.${fileName}.${process.pid}.${Date.now()}.tmp`);
      fs.writeFileSync(tmpPath, content, "utf8");
      fs.renameSync(tmpPath, finalPath);
    }

    for (const entry of fs.readdirSync(this.targetDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md") && !desiredFiles.has(entry.name)) {
        fs.unlinkSync(path.join(this.targetDir, entry.name));
      }
    }
  }
}
