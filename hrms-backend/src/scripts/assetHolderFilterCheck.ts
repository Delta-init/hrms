/**
 * All Assets by who holds them, a page at a time (2026-11-28: "filter assigned to … multiple select … pagination
 * server side"). On a scratch database, through the asset service: one person, several people, a department, people
 * and departments together (any of them), with a search on top; a bad id finds nothing rather than everything; pages
 * add up to the whole; the facets list who holds something, with counts, and nobody who holds nothing.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:<port>/hrms-assets-scratch JWT_SECRET=<32+> JWT_REFRESH_SECRET=<32+> \
 *   SUPER_ADMIN_EMAIL=sa@e2e.test SUPER_ADMIN_PASSWORD=x DOTENV_CONFIG_PATH=/nonexistent \
 *   bun --no-env-file src/scripts/assetHolderFilterCheck.ts
 */
import mongoose, { Types } from "mongoose";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/[\w-]*scratch[\w-]*$/.test(uri)) { console.error(`Refusing: needs a local scratch database, got ${uri}`); process.exit(1); }
for (const m of ["web-push", "imapflow", "mailparser"]) {
  try { Bun.resolveSync(m, import.meta.dir); } catch {
    Bun.plugin({ name: `stub-${m}`, setup(build) { build.module(m, () => ({ exports: { default: { setVapidDetails() {}, async sendNotification() {} }, ImapFlow: class {}, simpleParser: async () => ({}) }, loader: "object" })); } });
  }
}
let failures = 0, checks = 0;
const check = (label: string, ok: boolean, detail = "") => { checks++; if (ok) console.log(`  ✓ ${label}`); else { failures++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); } };

await mongoose.connect(uri);
await mongoose.connection.dropDatabase();
const { Asset } = await import("../models/Asset.js");
const { Employee } = await import("../models/Employee.js");
const { Department } = await import("../models/Department.js");
const { AssetService } = await import("../services/assetService.js");
const svc = new AssetService();

const [ann, bob, cat, idle] = [new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId(), new Types.ObjectId()];
const accounts = new Types.ObjectId();
await Employee.collection.insertMany([
  { _id: ann, name: "Ann Holder", employeeCode: "E1" }, { _id: bob, name: "Bob Holder", employeeCode: "E2" },
  { _id: cat, name: "Cat Holder", employeeCode: "E3" }, { _id: idle, name: "Idle Person", employeeCode: "E4" },
]);
await Department.collection.insertOne({ _id: accounts, name: "Accounts" });
let n = 0;
const make = (o: Record<string, unknown>) => ({ name: `Thing ${++n}`, assetTag: `T${n}`, category: "Laptop", status: "assigned", condition: "good", ...o });
await Asset.collection.insertMany([
  make({ assignedTo: ann }), make({ assignedTo: ann, name: "SIM card" }), make({ assignedTo: ann }),
  make({ assignedTo: bob }), make({ assignedTo: cat, name: "SIM card" }),
  make({ assignedDepartment: accounts }), make({ assignedDepartment: accounts }),
  ...Array.from({ length: 5 }, () => make({ status: "available" })),
]);
const names = (r: { records: Array<{ assignedTo?: unknown; assignedDepartment?: unknown }> }) => r.records.length;

check("one person: their three", names(await svc.list({ assignedTo: String(ann) } as never)) === 3);
check("two people: both of theirs (4)", names(await svc.list({ assignedTo: `${ann},${bob}` } as never)) === 4);
check("a department: what it holds (2)", names(await svc.list({ assignedDepartment: String(accounts) } as never)) === 2);
check("people and a department together: any of them (3 + 1 + 2 = 6)", names(await svc.list({ assignedTo: `${ann},${bob}`, assignedDepartment: String(accounts) } as never)) === 6);
check("…with a search on top: only the matching ones (Ann's SIM card)", names(await svc.list({ assignedTo: `${ann},${bob}`, assignedDepartment: String(accounts), search: "SIM" } as never)) === 1);
check("a bad id finds nothing, not everything", names(await svc.list({ assignedTo: "not-an-id" } as never)) === 0);
check("held by people + two people picked: just theirs", names(await svc.list({ holder: "person", assignedTo: `${ann},${cat}` } as never)) === 4);

const p1 = await svc.list({ page: "1", limit: "5" } as never) as any;
const p2 = await svc.list({ page: "2", limit: "5" } as never) as any;
const p3 = await svc.list({ page: "3", limit: "5" } as never) as any;
const all = new Set([...p1.records, ...p2.records, ...p3.records].map((r: any) => String(r._id)));
check("pages of 5: 5, 5, 2, together all 12 with no repeats", p1.records.length === 5 && p2.records.length === 5 && p3.records.length === 2 && all.size === 12, JSON.stringify(p1.pagination));
check("the pager is told the total and the pages", p1.pagination.total === 12 && p1.pagination.totalPages === 3);
const filtered = await svc.list({ assignedTo: `${ann},${bob}`, page: "2", limit: "3" } as never) as any;
check("a filter pages too: 4 found, page 2 of 3-a-page holds 1", filtered.pagination.total === 4 && filtered.records.length === 1);

const f = await svc.facets() as any;
check("facets list the people who hold something, by name, with counts", JSON.stringify(f.people.map((p: any) => [p.label, p.count])) === JSON.stringify([["Ann Holder", 3], ["Bob Holder", 1], ["Cat Holder", 1]]), JSON.stringify(f.people));
check("…with their code", f.people[0].sub === "E1");
check("…and not someone who holds nothing", !f.people.some((p: any) => p.label === "Idle Person"));
check("departments that hold something are still there", f.departments.length === 1 && f.departments[0].count === 2);

await mongoose.connection.dropDatabase();
await mongoose.disconnect();
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
