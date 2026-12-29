// Read-only: who may try to sign in to the live database directly?
//
//   pnpm database:access:check
//
// Reads the project's network restrictions list (one GET of the Supabase
// Management API, never a database login) and says closed, limited or open to
// every address. It needs no GitHub: the backup job, which keeps the list closed
// (.github/backup/database-access.sh), leaves it as it is when it does not run.
// SUPABASE_ACCESS_TOKEN comes from the environment or .env.local. It changes
// nothing and prints how many addresses are listed, never which.
//
// Exit 0: closed or limited. Exit 1: open to every address, or not readable.
import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { fetchManagementApi } from "./lib/supabase-management";

/** Addresses no computer can have: the backup job's way of writing "nobody". */
const NOBODY = new Set(["192.0.2.1/32", "2001:db8::1/128"]);

export type Access = { state: "closed" | "limited" | "open" | "unknown"; addresses: number };

/** An empty list accepts every address of that kind, and so does a /0. */
export function readAccess(answer: unknown): Access {
  const { status, config } = (answer ?? {}) as {
    status?: unknown;
    config?: { dbAllowedCidrs?: unknown; dbAllowedCidrsV6?: unknown };
  };
  const lists = [config?.dbAllowedCidrs, config?.dbAllowedCidrsV6];
  const readable = lists.every(
    (list): list is string[] =>
      Array.isArray(list) && list.every((entry) => typeof entry === "string")
  );
  if (!readable) return { state: "unknown", addresses: 0 };
  const listed = lists.flat().filter((entry) => !NOBODY.has(entry));
  // Stored but not applied means Supabase does not enforce the list (yet).
  const open =
    status !== "applied" ||
    lists.some((list) => list.length === 0 || list.some((entry) => /\/0+$/.test(entry)));
  if (open) return { state: "open", addresses: listed.length };
  return { state: listed.length ? "limited" : "closed", addresses: listed.length };
}

export const MESSAGES: Record<Access["state"], (addresses: number) => string> = {
  closed: () => "Closed: no address may sign in to the database directly.",
  limited: (addresses) =>
    `Limited: ${addresses} address(es) may try to sign in. Take away any that is not needed today.`,
  open: () =>
    "OPEN: every address on the internet may try to sign in to the database (the password still protects it). RUNBOOK, 'Database login addresses', says how to close it.",
  unknown: () => "Not known: Supabase's answer was not a network restrictions list.",
};

async function main() {
  const token = process.env.SUPABASE_ACCESS_TOKEN?.trim();
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN is not set (.env.local)");
  const { env } = parse(readFileSync("wrangler.toml", "utf8")) as {
    env?: { production?: { vars?: { FOUNDATION_PROJECT_REF?: string } } };
  };
  const project = env?.production?.vars?.FOUNDATION_PROJECT_REF;
  if (!project || !/^[a-z]{20}$/.test(project))
    throw new Error("FOUNDATION_PROJECT_REF is not in wrangler.toml");
  const access = readAccess(
    await fetchManagementApi<unknown>(token, `/projects/${project}/network-restrictions`)
  );
  console.log(MESSAGES[access.state](access.addresses));
  if (access.state === "open" || access.state === "unknown") process.exitCode = 1;
}

if (/check-database-access\.ts$/.test(process.argv[1]?.replace(/\\/g, "/") ?? ""))
  main().catch((error: unknown) => {
    console.error(`Not checked: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  });
