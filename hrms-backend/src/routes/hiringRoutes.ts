import { Router } from "express";
import {
  createRequisition, getRequisitions, getRequisitionById,
  updateRequisition, reviewRequisition, deleteRequisition, withdrawRequisition, getHiringWorkflowState, uploadJd, getReplaceable, getOtherOrgs,
  setRequisitionQuestions, setRequisitionStanding,
} from "../controllers/jobRequisitionController.js";
import {
  createCandidate, getCandidates, getCandidateById, updateCandidate, deleteCandidate,
  uploadResume, applyCandidate, getPipeline, getApplications, moveApplication, deleteApplication,
  getPendingOffers, decideOffer,
} from "../controllers/candidateController.js";
import {
  scheduleInterview, getInterviews, getInterviewById, updateInterview,
  cancelInterview, deleteInterview, getConflicts, submitFeedback, deleteFeedback,
  getMyInterviews, getMySheet, saveMySheet, getInterviewResults,
} from "../controllers/interviewController.js";
import { getHirePrefill, hireApplicant, unlinkHire } from "../controllers/hireController.js";
import {
  getOfferTemplates, getOfferLetterTemplates, createOfferTemplate, updateOfferTemplate, deleteOfferTemplate, getOfferInboxStatus,
  previewOffer, sendOffer, getOfferThread, uploadSignedOffer,
} from "../controllers/offerController.js";
import { authenticate } from "../middleware/auth.js";
import { uploadSingle } from "../middleware/upload.js";
import { checkPermission, checkPermissionOrDepartmentHead } from "../middleware/permissions.js";

const router = Router();

router.use(authenticate);

router.get("/workflow", checkPermission("hiring", "view"), getHiringWorkflowState);

// Department heads, without the hiring permission, may see and raise
// requisitions for the departments they run. The route only admits them; the
// controller hands the service their id and the service scopes every read and
// checks every write against their departments. Deciding and deleting stay
// with the permission.
router.get("/requisitions", checkPermissionOrDepartmentHead("hiring", "view"), getRequisitions);
router.post("/requisitions", checkPermissionOrDepartmentHead("hiring", "create"), createRequisition);
// Before "/requisitions/:id".
router.get("/requisitions/replaceable", checkPermissionOrDepartmentHead("hiring", "create"), getReplaceable);
// Team heads raising for another organisation (2026-12-15).
router.get("/requisitions/other-orgs", checkPermissionOrDepartmentHead("hiring", "create"), getOtherOrgs);
router.get("/requisitions/:id", checkPermissionOrDepartmentHead("hiring", "view"), getRequisitionById);
router.put("/requisitions/:id", checkPermissionOrDepartmentHead("hiring", "edit"), updateRequisition);
// The interview questions stay editable after approval. The route admits
// anyone who can read requisitions; the service lets through only the one who
// raised it and whoever holds hiring edit.
router.put("/requisitions/:id/questions", checkPermissionOrDepartmentHead("hiring", "view"), setRequisitionQuestions);
// Active / closed / cancelled once approved, and the priority. Same admission
// as the questions: the service lets through the raiser and hiring edit.
router.patch("/requisitions/:id/standing", checkPermissionOrDepartmentHead("hiring", "view"), setRequisitionStanding);
// Approving is its own permission, and the workflow narrows it further to the
// role holding the current step.
router.patch("/requisitions/:id/review", checkPermission("hiring", "approve"), reviewRequisition);
// Whoever raised it may withdraw it, as may HR — the service checks which.
router.patch("/requisitions/:id/withdraw", withdrawRequisition);
router.delete("/requisitions/:id", checkPermission("hiring", "delete"), deleteRequisition);
router.post("/requisitions/:id/jd", checkPermissionOrDepartmentHead("hiring", "edit"), uploadSingle, uploadJd);

// ── Candidates ───────────────────────────────────────────────────────────────
router.get("/candidates", checkPermission("hiring", "view"), getCandidates);
router.post("/candidates", checkPermission("hiring", "create"), createCandidate);
router.get("/candidates/:id", checkPermission("hiring", "view"), getCandidateById);
router.put("/candidates/:id", checkPermission("hiring", "edit"), updateCandidate);
router.post("/candidates/:id/resume", checkPermission("hiring", "edit"), uploadSingle, uploadResume);
router.delete("/candidates/:id", checkPermission("hiring", "delete"), deleteCandidate);

// ── Applications ─────────────────────────────────────────────────────────────
router.get("/applications", checkPermission("hiring", "view"), getApplications);
// Offers waiting on management. Visible to anyone who can see hiring; the
// decision itself is checked against the role in the controller.
router.get("/offers/pending", checkPermission("hiring", "view"), getPendingOffers);
router.patch("/applications/:id/offer", checkPermission("hiring", "view"), decideOffer);
router.post("/applications", checkPermission("hiring", "create"), applyCandidate);
router.patch("/applications/:id", checkPermission("hiring", "edit"), moveApplication);
router.delete("/applications/:id", checkPermission("hiring", "delete"), deleteApplication);
// Heads read their own requisitions' pipeline, trimmed — see getPipeline.
router.get("/requisitions/:id/pipeline", checkPermissionOrDepartmentHead("hiring", "view"), getPipeline);
router.get("/requisitions/:id/interview-results", checkPermissionOrDepartmentHead("hiring", "view"), getInterviewResults);

// ── Interviews ───────────────────────────────────────────────────────────────
// The marking sheets. No hiring permission: being on the interview's panel is
// what lets someone in, and the service checks exactly that.
router.get("/my-interviews", getMyInterviews);
router.get("/my-interviews/:id", getMySheet);
router.put("/my-interviews/:id", saveMySheet);

router.get("/interviews/conflicts", checkPermission("hiring", "view"), getConflicts);
router.get("/interviews", checkPermission("hiring", "view"), getInterviews);
router.post("/interviews", checkPermission("hiring", "create"), scheduleInterview);
router.get("/interviews/:id", checkPermission("hiring", "view"), getInterviewById);
router.put("/interviews/:id", checkPermission("hiring", "edit"), updateInterview);
router.patch("/interviews/:id/cancel", checkPermission("hiring", "edit"), cancelInterview);
router.delete("/interviews/:id", checkPermission("hiring", "delete"), deleteInterview);
// Leaving feedback is not an edit right — the panel writes their own verdict,
// and the service refuses anyone not on it.
router.post("/interviews/:id/feedback", checkPermission("hiring", "view"), submitFeedback);
router.delete("/feedback/:id", checkPermission("hiring", "view"), deleteFeedback);

// ── Hiring somebody ──────────────────────────────────────────────────────────
// Creating an employee is an employees-module action, so it is gated on that
// rather than on `hiring` — recruiting rights should not confer the ability to
// add people to the payroll.
// Offers by email: the templates, sending one, and the thread it starts —
// replies are read from the HR mailbox, or a signed copy uploaded by hand.
router.get("/offer-templates", checkPermission("hiring", "view"), getOfferTemplates);
router.get("/offer-letter-templates", checkPermission("hiring", "view"), getOfferLetterTemplates);
router.post("/offer-templates", checkPermission("hiring", "edit"), createOfferTemplate);
router.put("/offer-templates/:id", checkPermission("hiring", "edit"), updateOfferTemplate);
router.delete("/offer-templates/:id", checkPermission("hiring", "edit"), deleteOfferTemplate);
router.get("/offer-inbox", checkPermission("hiring", "view"), getOfferInboxStatus);
router.post("/applications/:id/offer/preview", checkPermission("hiring", "edit"), previewOffer);
router.post("/applications/:id/offer/send", checkPermission("hiring", "edit"), sendOffer);
router.get("/applications/:id/offer/mails", checkPermission("hiring", "view"), getOfferThread);
router.post("/applications/:id/offer/signed", checkPermission("hiring", "edit"), uploadSingle, uploadSignedOffer);

router.get("/applications/:id/hire", checkPermission("employees", "create"), getHirePrefill);
router.post("/applications/:id/hire", checkPermission("employees", "create"), hireApplicant);
router.delete("/applications/:id/hire", checkPermission("employees", "edit"), unlinkHire);

export default router;
