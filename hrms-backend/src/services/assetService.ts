import { Types } from "mongoose";
import { Asset } from "../models/Asset.js";
import { Employee } from "../models/Employee.js";
import { Department } from "../models/Department.js";
import type {
  CreateAssetInput, UpdateAssetInput, IssueAssetInput, BulkIssueAssetInput, ReturnAssetInput, HolderQuery,
} from "../validations/assetValidation.js";
import type { PaginationQuery } from "../types/index.js";
import { buildPagination } from "../utils/response.js";
import { scoped, orgFilter, getOrgId } from "../utils/orgContext.js";
import { searchRegex, parsePagination } from "../utils/query.js";

interface AssetQuery extends PaginationQuery {
  status?: string;
  category?: string;
  /** Employee id, or several comma-separated — what they hold. */
  assignedTo?: string;
  /** Department id, or several comma-separated — what that department holds. With assignedTo, either matches. */
  assignedDepartment?: string;
  /** "person" or "department": only what is held by that kind of holder. */
  holder?: string;
  /** Office or site the thing lives at, as the register spells it. */
  branch?: string;
  /** Employee id — things they were issued at some point but no longer hold. */
  previouslyAssignedTo?: string;
}

const POP = [
  { path: "assignedTo", select: "name employeeCode designation" },
  { path: "assignedDepartment", select: "name code" },
  { path: "history.employee", select: "name employeeCode" },
  { path: "history.department", select: "name code" },
];

/** People who can be handed something: anyone still on the books. */
const LEFT = ["terminated", "resigned"];

export class AssetService {
  async create(input: CreateAssetInput, createdBy: string) {
    const existing = await Asset.findOne(scoped({ assetTag: input.assetTag }));
    if (existing) throw Object.assign(new Error("An asset with this tag already exists"), { statusCode: 409 });
    const doc = await Asset.create({
      organization: getOrgId(),
      ...input,
      status: "available",
      createdBy,
    });
    return Asset.findById(doc._id).populate(POP);
  }

  /** Self-service — assets currently assigned to the caller. */
  async listMine(userId: string, query: AssetQuery) {
    const employee = await Employee.findOne(scoped({ user: userId })).select("_id");
    if (!employee) return { records: [], pagination: buildPagination(0, 1, 20) };
    return this.list({ ...query, assignedTo: String(employee._id) });
  }

  /**
   * The category and branch values this organisation actually uses.
   *
   * Both fields are open text, so the filter dropdowns cannot be built from a
   * constant without going stale the moment somebody adds a kind of thing
   * nobody had bought before. Asking the data is the only answer that stays
   * true, and it is two grouped counts over an indexed field.
   */
  async facets() {
    // An aggregation gets no schema casting, so the org id has to be a real
    // ObjectId here — handed a string, $match silently matches nothing and the
    // filters come back empty rather than erroring.
    const orgId = getOrgId();
    const match: Record<string, unknown> = orgId ? { organization: new Types.ObjectId(orgId) } : {};
    const [categories, branches, departments, people] = await Promise.all([
      Asset.aggregate([{ $match: match }, { $group: { _id: "$category", count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      Asset.aggregate([{ $match: { ...match, branch: { $nin: ["", null] } } }, { $group: { _id: "$branch", count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
      Asset.aggregate([{ $match: { ...match, assignedDepartment: { $ne: null } } }, { $group: { _id: "$assignedDepartment", count: { $sum: 1 } } }]),
      // Who holds something now, for the "Assigned to" filter (2026-11-28) — only people it would find.
      Asset.aggregate([{ $match: { ...match, assignedTo: { $ne: null } } }, { $group: { _id: "$assignedTo", count: { $sum: 1 } } }]),
    ]);
    const holders = new Map(
      (await Employee.find({ _id: { $in: people.map((p) => p._id) } }).select("name employeeCode").lean())
        .map((e) => [String(e._id), { name: String(e.name ?? ""), code: String(e.employeeCode ?? "") }])
    );
    // Only the departments that hold something, named — the filter offers what would match.
    const names = new Map(
      (await Department.find({ _id: { $in: departments.map((d) => d._id) } }).select("name").lean())
        .map((d) => [String(d._id), String(d.name ?? "")])
    );
    return {
      categories: categories.filter((c) => c._id).map((c) => ({ value: String(c._id), count: c.count })),
      branches: branches.map((b) => ({ value: String(b._id), count: b.count })),
      departments: departments
        .filter((d) => names.has(String(d._id)))
        .map((d) => ({ value: String(d._id), label: names.get(String(d._id))!, count: d.count }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      people: people
        .filter((p) => holders.has(String(p._id)))
        .map((p) => ({ value: String(p._id), label: holders.get(String(p._id))!.name, sub: holders.get(String(p._id))!.code, count: p.count }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  }

  /**
   * Who an asset can be issued to, for the Issue dialog.
   *
   * Its own list rather than the employee directory, because issuing an asset is an Assets job: the Business
   * Administrator holds Assets but not Employees (2026-11-20 — "Lallu is not seeing other employees"), and the
   * directory's records carry far more than a name. This hands back only what picking somebody needs.
   */
  async holders(query: HolderQuery) {
    const rx = query.search ? searchRegex(query.search) : null;
    if (query.kind === "department") {
      const rows = await Department.find(scoped({ status: { $ne: "inactive" }, ...(rx ? { $or: [{ name: rx }, { code: rx }] } : {}) }))
        .select("name code").sort({ name: 1 }).limit(query.limit).lean();
      return rows.map((d) => ({ _id: String(d._id), name: String(d.name ?? ""), sub: d.code ? String(d.code) : "" }));
    }
    const rows = await Employee.find(scoped({ status: { $nin: LEFT }, ...(rx ? { $or: [{ name: rx }, { employeeCode: rx }] } : {}) }))
      .select("name employeeCode department").populate("department", "name").sort({ name: 1 }).limit(query.limit).lean();
    return rows.map((e) => {
      const dept = e.department && typeof e.department === "object" && "name" in e.department ? String((e.department as { name?: string }).name ?? "") : "";
      return { _id: String(e._id), name: String(e.name ?? ""), sub: [e.employeeCode, dept].filter(Boolean).join(" · ") };
    });
  }

  async list(query: AssetQuery) {
    const { page, limit, skip } = parsePagination(query, 20, 200);

    const filter: Record<string, unknown> = { ...orgFilter() };
    if (query.status) filter.status = query.status;
    if (query.category) filter.category = query.category;
    // One or several people and departments (2026-11-28: "filter assigned to … multiple select") — any of them.
    const and: Record<string, unknown>[] = [];
    const idList = (v?: string) => (v ?? "").split(",").map((x) => x.trim()).filter((x) => /^[a-f0-9]{24}$/i.test(x));
    const people = idList(query.assignedTo), departments = idList(query.assignedDepartment);
    const heldBy = [
      ...(people.length ? [{ assignedTo: people.length === 1 ? people[0] : { $in: people } }] : []),
      ...(departments.length ? [{ assignedDepartment: departments.length === 1 ? departments[0] : { $in: departments } }] : []),
    ];
    if (heldBy.length === 1) Object.assign(filter, heldBy[0]);
    else if (heldBy.length > 1) and.push({ $or: heldBy });
    // An id that isn't one finds nothing, rather than everything.
    if ((query.assignedTo && !people.length) || (query.assignedDepartment && !departments.length)) filter._id = null;
    if (query.holder === "person") filter.assignedTo = filter.assignedTo ?? { $ne: null };
    if (query.holder === "department") filter.assignedDepartment = filter.assignedDepartment ?? { $ne: null };
    if (query.branch) filter.branch = query.branch;

    /**
     * What somebody used to hold.
     *
     * Returning an asset clears `assignedTo`, so the record of who had it
     * survives only in its history. Matching an `issued` entry naming them, and
     * excluding anything they still hold, is what separates "used to have this"
     * from "has this now" — the two answers a leaver's checklist needs side by
     * side.
     *
     * `$ne` also covers assets now assigned to nobody, which is exactly what a
     * returned one looks like.
     */
    if (query.previouslyAssignedTo) {
      filter.history = { $elemMatch: { employee: query.previouslyAssignedTo, action: "issued" } };
      filter.assignedTo = { $ne: query.previouslyAssignedTo };
    }
    if (query.search) {
      // A department's name finds what it holds — "Accounts" should bring up the Accounts cabin's things.
      const depts = await Department.find(scoped({ name: searchRegex(query.search) })).select("_id").limit(20).lean();
      filter.$or = [
        { name: searchRegex(query.search) },
        { assetTag: searchRegex(query.search) },
        { serialNumber: searchRegex(query.search) },
        // The register's own words about a thing — the location it sits in, and
        // for anything imported, the name the sheet gave as its holder. Both are
        // what somebody actually types when hunting for an asset by hand.
        { location: searchRegex(query.search) },
        { notes: searchRegex(query.search) },
        ...(depts.length ? [{ assignedDepartment: { $in: depts.map((d) => d._id) } }] : []),
      ];
    }

    if (and.length) filter.$and = and;

    const sortable = new Set(["name", "assetTag", "category", "status", "purchaseDate", "createdAt"]);
    const sortField = query.sortBy && sortable.has(query.sortBy) ? query.sortBy : "createdAt";
    const sortDir = query.sortOrder === "asc" ? 1 : -1;

    const [records, total] = await Promise.all([
      // _id breaks ties: rows added in the same instant (an import) would otherwise repeat or go missing between pages.
      Asset.find(filter).populate(POP).sort({ [sortField]: sortDir, _id: sortDir }).skip(skip).limit(limit),
      Asset.countDocuments(filter),
    ]);
    return { records, pagination: buildPagination(total, page, limit) };
  }

  async getById(id: string) {
    const record = await Asset.findOne(scoped({ _id: id })).populate(POP);
    if (!record) throw Object.assign(new Error("Asset not found"), { statusCode: 404 });
    return record;
  }

  async update(id: string, input: UpdateAssetInput) {
    const record = await Asset.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Asset not found"), { statusCode: 404 });
    if (input.assetTag && input.assetTag !== record.assetTag) {
      const clash = await Asset.findOne(scoped({ assetTag: input.assetTag, _id: { $ne: id } }));
      if (clash) throw Object.assign(new Error("An asset with this tag already exists"), { statusCode: 409 });
    }
    Object.assign(record, input);
    await record.save();
    return Asset.findById(id).populate(POP);
  }

  async remove(id: string) {
    const record = await Asset.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Asset not found"), { statusCode: 404 });
    if (record.status === "assigned")
      throw Object.assign(new Error("This asset is currently assigned; return it before deleting"), { statusCode: 400 });
    await Asset.deleteOne({ _id: record._id });
    return { message: "Asset deleted successfully" };
  }

  /** The person or department an issue names, checked: one that exists here, and a person still on the books. */
  private async resolveHolder(input: { employee?: string; department?: string }) {
    if (input.department) {
      const department = await Department.findOne(scoped({ _id: input.department, status: { $ne: "inactive" } })).select("_id");
      if (!department) throw Object.assign(new Error("Department not found"), { statusCode: 404 });
      return { employee: null as unknown, department: department._id as unknown };
    }
    const employee = await Employee.findOne(scoped({ _id: input.employee })).select("_id status");
    if (!employee) throw Object.assign(new Error("Employee not found"), { statusCode: 404 });
    if (LEFT.includes(String(employee.status))) throw Object.assign(new Error("They have left — choose someone still here"), { statusCode: 400 });
    return { employee: employee._id as unknown, department: null as unknown };
  }

  /** Hand one loaded asset over, with its history entry. The caller saves it. */
  private applyIssue(
    record: InstanceType<typeof Asset>, holder: { employee: unknown; department: unknown },
    input: { condition?: IssueAssetInput["condition"]; notes?: string }, actorId: string, now: Date
  ) {
    record.assignedTo = holder.employee as never;
    record.assignedDepartment = holder.department as never;
    record.assignedDate = now;
    record.status = "assigned";
    if (input.condition) record.condition = input.condition;
    record.history.push({
      action: "issued", employee: holder.employee as never, department: holder.department as never, date: now,
      condition: input.condition ?? record.condition, notes: input.notes, by: actorId as never,
    });
  }

  /** Issue an available asset to a person or to a department. */
  async issue(id: string, input: IssueAssetInput, actorId: string) {
    const record = await Asset.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Asset not found"), { statusCode: 404 });
    if (record.status !== "available")
      throw Object.assign(new Error(`This asset is ${record.status} and cannot be issued`), { statusCode: 400 });
    const holder = await this.resolveHolder(input);
    this.applyIssue(record, holder, input, actorId, new Date());
    await record.save();
    return Asset.findById(id).populate(POP);
  }

  /**
   * Issue several at once to one person or one department (2026-11-20 — "bulk select, issue").
   *
   * All or nothing: every asset is checked before any is touched, so a batch never ends half-issued with the
   * reason buried in a count. Each one keeps its own condition and gets its own history entry.
   */
  async bulkIssue(input: BulkIssueAssetInput, actorId: string) {
    const ids = [...new Set(input.ids)];
    const records = await Asset.find(scoped({ _id: { $in: ids } }));
    if (records.length !== ids.length) {
      const missing = ids.length - records.length;
      throw Object.assign(new Error(`${missing} of these asset${missing === 1 ? " wasn't" : "s weren't"} found — refresh and try again`), { statusCode: 404 });
    }
    const busy = records.filter((r) => r.status !== "available");
    if (busy.length) {
      const list = busy.slice(0, 8).map((r) => `${r.assetTag} (${r.status})`).join(", ");
      throw Object.assign(new Error(`Nothing was issued — not available: ${list}${busy.length > 8 ? ` and ${busy.length - 8} more` : ""}`), { statusCode: 400 });
    }
    const holder = await this.resolveHolder(input);
    const now = new Date();
    for (const r of records) {
      this.applyIssue(r, holder, { notes: input.notes }, actorId, now);
      await r.save();
    }
    return { issued: records.length };
  }

  /** Return a currently-assigned asset, optionally routing it to maintenance. */
  async returnAsset(id: string, input: ReturnAssetInput, actorId: string) {
    const record = await Asset.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Asset not found"), { statusCode: 404 });
    if (record.status !== "assigned")
      throw Object.assign(new Error("This asset is not currently assigned"), { statusCode: 400 });

    const now = new Date();
    const returnedFrom = record.assignedTo ?? null;
    const returnedFromDepartment = record.assignedDepartment ?? null;
    record.assignedTo = null;
    record.assignedDepartment = null;
    record.assignedDate = null;
    record.condition = input.condition;
    record.status = input.sendToMaintenance || input.condition === "damaged" ? "maintenance" : "available";
    record.history.push({
      action: "returned", employee: returnedFrom as never, department: returnedFromDepartment as never, date: now,
      condition: input.condition, notes: input.notes, by: actorId as never,
    });
    if (record.status === "maintenance") {
      record.history.push({ action: "sent_to_maintenance", date: now, condition: input.condition, by: actorId as never });
    }
    await record.save();
    return Asset.findById(id).populate(POP);
  }

  /** Bring a maintenance asset back into the available pool. */
  async markAvailable(id: string, actorId: string) {
    const record = await Asset.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Asset not found"), { statusCode: 404 });
    if (record.status !== "maintenance")
      throw Object.assign(new Error("Only assets in maintenance can be marked available"), { statusCode: 400 });
    record.status = "available";
    record.history.push({ action: "returned", date: new Date(), condition: record.condition, notes: "Maintenance complete", by: actorId as never });
    await record.save();
    return Asset.findById(id).populate(POP);
  }

  /** Permanently retire an asset (no longer issuable). */
  async retire(id: string, actorId: string) {
    const record = await Asset.findOne(scoped({ _id: id }));
    if (!record) throw Object.assign(new Error("Asset not found"), { statusCode: 404 });
    if (record.status === "assigned")
      throw Object.assign(new Error("Return this asset before retiring it"), { statusCode: 400 });
    record.status = "retired";
    record.history.push({ action: "retired", date: new Date(), by: actorId as never });
    await record.save();
    return Asset.findById(id).populate(POP);
  }
}
