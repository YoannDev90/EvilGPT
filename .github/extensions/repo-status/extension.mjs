// Extension: repo-status
// A repository status canvas for branch, working tree, and recent commits
//
// This single-file skeleton is a starting point. For more complex canvases
// (multiple actions with non-trivial logic, shared state, a custom renderer,
// etc.) prefer splitting things out: move each action handler into its own
// function, extract `open`/`onClose` into helpers, and pull large units
// (renderer assets, schema definitions, shared utilities) into sibling files
// imported from this entry point. Keep extension.mjs focused on wiring.

import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { joinSession, createCanvas } from "@microsoft/copilot-sdk/extension";

const servers = new Map();
let workspacePath;

function git(cwd, args) {
    return new Promise((resolve) => {
        execFile("git", args, { cwd, encoding: "utf8" }, (error, stdout, stderr) => {
            resolve({
                ok: !error,
                stdout: stdout.trim(),
                stderr: stderr.trim(),
            });
        });
    });
}

async function getStatus() {
    const candidates = [process.cwd(), workspacePath].filter(Boolean);
    let cwd;
    for (const candidate of candidates) {
        const probe = await git(candidate, ["rev-parse", "--show-toplevel"]);
        if (probe.ok) {
            cwd = probe.stdout;
            break;
        }
    }
    if (!cwd) return { error: "No Git workspace is available." };

    const [branch, status, recent, root] = await Promise.all([
        git(cwd, ["branch", "--show-current"]),
        git(cwd, ["status", "--short", "--branch"]),
        git(cwd, ["log", "-5", "--pretty=format:%h%x09%as%x09%s"]),
        git(cwd, ["rev-parse", "--show-toplevel"]),
    ]);

    return {
        branch: branch.ok ? branch.stdout || "HEAD" : "Unknown",
        root: root.ok ? root.stdout : cwd,
        status: status.ok ? status.stdout : `Git error: ${status.stderr}`,
        recent: recent.ok
            ? recent.stdout.split("\n").filter(Boolean).map((line) => {
                const [hash, date, ...subject] = line.split("\t");
                return { hash, date, subject: subject.join("\t") };
            })
            : [],
    };
}

function renderHtml(instanceId) {
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Repository Status</title>
    <style>
      :root { --status-bar-color: var(--background-color-default, #ffffff); }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--background-color-default, #ffffff);
        color: var(--text-color-default, #1f2328);
        font-family: var(--font-sans, system-ui, sans-serif);
        font-size: var(--text-body-medium, 14px);
      }
      main { max-width: 760px; margin: 0 auto; padding: 24px; }
      header { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
      h1 { margin: 0; font-size: var(--text-title-large, 26px); }
      button {
        border: 1px solid var(--border-color-default, #d0d7de);
        border-radius: 6px;
        background: var(--background-color-default, #ffffff);
        color: var(--text-color-default, #1f2328);
        padding: 8px 12px;
        cursor: pointer;
      }
      button:hover { border-color: var(--color-focus-outline, #0969da); }
      .card {
        margin-top: 16px;
        border: 1px solid var(--border-color-default, #d0d7de);
        border-radius: 8px;
        overflow: hidden;
      }
      .branch { padding: 16px; border-bottom: 1px solid var(--border-color-default, #d0d7de); }
      .branch strong { color: var(--true-color-blue, #0969da); font-family: var(--font-mono, monospace); }
      pre {
        margin: 0;
        padding: 16px;
        min-height: 96px;
        white-space: pre-wrap;
        font-family: var(--font-mono, monospace);
        color: var(--text-color-muted, #656d76);
      }
      table { width: 100%; border-collapse: collapse; }
      th, td { text-align: left; padding: 10px 16px; border-top: 1px solid var(--border-color-default, #d0d7de); }
      th { color: var(--text-color-muted, #656d76); font-weight: 600; }
      code { font-family: var(--font-mono, monospace); }
      .muted { color: var(--text-color-muted, #656d76); }
      #error { color: var(--true-color-red, #cf222e); }
    </style>
  </head>
  <body>
    <main>
      <header>
        <h1>Repository Status</h1>
        <button id="refresh" type="button">Refresh</button>
      </header>
      <div id="error" role="alert"></div>
      <section class="card">
        <div class="branch">Branch: <strong id="branch">Loading...</strong></div>
        <pre id="status">Loading repository state...</pre>
      </section>
      <section class="card">
        <table>
          <thead><tr><th>Commit</th><th>Date</th><th>Subject</th></tr></thead>
          <tbody id="commits"><tr><td colspan="3" class="muted">Loading...</td></tr></tbody>
        </table>
      </section>
    </main>
    <script>
      async function refresh() {
        try {
          const response = await fetch("/api/status");
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Unable to read repository status");
          document.getElementById("error").textContent = "";
          document.getElementById("branch").textContent = data.branch;
          document.getElementById("status").textContent = data.status;
          document.getElementById("commits").innerHTML = data.recent.map((commit) =>
            "<tr><td><code>" + commit.hash + "</code></td><td>" + commit.date +
            "</td><td>" + commit.subject.replace(/[&<>"']/g, (char) =>
              ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
            ) + "</td></tr>"
          ).join("") || '<tr><td colspan="3" class="muted">No commits found</td></tr>';
        } catch (failure) {
          document.getElementById("error").textContent = failure.message;
        }
      }
      document.getElementById("refresh").addEventListener("click", refresh);
      refresh();
    </script>
  </body>
</html>`;
}

async function startServer(instanceId) {
    const server = createServer(async (req, res) => {
        if (req.url === "/api/status") {
            const status = await getStatus();
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.statusCode = status.error ? 500 : 200;
            res.end(JSON.stringify(status));
            return;
        }
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(renderHtml(instanceId));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    return { server, url: `http://127.0.0.1:${port}/` };
}

const session = await joinSession({
    canvases: { definitions: [
        createCanvas({
            id: "repo-status",
            displayName: "Repository Status",
            description: "Show the current Git branch, working tree, and recent commits.",
            actions: [
                {
                    name: "refresh_status",
                    description: "Refresh and return the repository status.",
                    handler: async () => await getStatus(),
                },
            ],
            open: async (ctx) => {
                workspacePath = session.workspacePath || workspacePath;
                let entry = servers.get(ctx.instanceId);
                if (!entry) {
                    entry = await startServer(ctx.instanceId);
                    servers.set(ctx.instanceId, entry);
                }
                return { title: "Repository Status", url: entry.url };
            },
            onClose: async (ctx) => {
                const entry = servers.get(ctx.instanceId);
                if (entry) {
                    servers.delete(ctx.instanceId);
                    await new Promise((resolve) => entry.server.close(() => resolve()));
                }
            },
        }),
    ] },
});
