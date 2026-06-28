import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { ConfigManager } from './config';

export class ContextManager {
  /**
   * Retrieves context from files like CHANGELOG.md or ROADMAP.md in the workspace.
   * Only reads the first 4000 characters of each file to avoid bloating the context window.
   */
  public static async getWorkspaceContext(repoRootPath: string): Promise<string> {
    if (!ConfigManager.getIncludeWorkspaceDocs()) {
      return '';
    }

    const contextFiles = ConfigManager.getContextFiles();
    // Default fallback list of common documentation names if list is empty
    const filesToScan = contextFiles.length > 0 
      ? contextFiles 
      : ['CHANGELOG.md', 'ROADMAP.md', 'TODO.md', 'OVERVIEW.md'];

    let contextContent = '';

    for (const fileName of filesToScan) {
      const filePath = path.join(repoRootPath, fileName);
      if (fs.existsSync(filePath)) {
        try {
          const stats = fs.statSync(filePath);
          if (stats.isFile()) {
            const fd = fs.openSync(filePath, 'r');
            // Read at most 4000 bytes
            const buffer = Buffer.alloc(4000);
            const bytesRead = fs.readSync(fd, buffer, 0, 4000, 0);
            fs.closeSync(fd);

            const content = buffer.toString('utf8', 0, bytesRead);
            if (content.trim()) {
              contextContent += `\n---\n[CONTEXT FILE: ${fileName}]\n${content.trim()}\n---\n`;
            }
          }
        } catch (e) {
          console.warn(`[Glow] Failed to read context file ${fileName}:`, e);
        }
      }
    }

    return contextContent;
  }
}
