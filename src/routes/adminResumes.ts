import { Router, type RequestHandler } from "express";
import multer from "multer";
import { createHash } from "node:crypto";
import { supabase } from "../db";
import { resolveAuthContext } from "../middleware/auth-context";

const router = Router();
const bucket = "admin-resumes";
const fileKey = /^[a-f0-9]{64}--[\w.-]{1,110}\.(pdf|docx)$/i;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 } });

export const requireDirectoryAdmin: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const user = await resolveAuthContext(req);
  if (!user?.directoryAdmin) {
    res.status(user ? 403 : 401).json({ error: "Sign in with the approved Google admin account." });
    return;
  }
  next();
};

router.use(requireDirectoryAdmin);
router.get("/session", (_req, res) => { res.json({ authorized: true }); });

router.use(async (_req, res, next) => {
  if (!supabase) return res.status(503).json({ error: "Storage unavailable" });
  const storage = supabase.storage;
  let { data } = await storage.getBucket(bucket);
  if (!data) {
    await storage.createBucket(bucket, { public: false, fileSizeLimit: 5242880,
      allowedMimeTypes: ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"] });
    data = (await storage.getBucket(bucket)).data;
  }
  if (!data || data.public) return res.status(503).json({ error: "Private resume storage unavailable" });
  next();
});

router.get("/", async (req, res) => {
  const offset = Math.max(0, parseInt(String(req.query.offset), 10) || 0);
  const { data, error } = await supabase!.storage.from(bucket).list("", {
    limit: 51, offset, sortBy: { column: "created_at", order: "desc" },
    search: String(req.query.search || "").trim().slice(0, 100),
  });
  if (error) throw error;
  res.json({ more: data.length > 50, files: data.slice(0, 50).map(item => ({
    id: item.name, name: item.name.slice(66), size: item.metadata?.size, created: item.created_at,
  })) });
});

router.post("/", (req, res, next) => {
  upload.single("resume")(req, res, err => err ? res.status(400).json({ error: "Choose one file up to 5 MB." }) : next());
}, async (req, res) => {
  const file = req.file;
  if (!file?.size) return res.status(400).json({ error: "Choose a non-empty resume." });
  const { originalname, buffer } = file;
  const pdf = /\.pdf$/i.test(originalname) && buffer.subarray(0, 5).toString() === "%PDF-";
  const docx = /\.docx$/i.test(originalname) && buffer.subarray(0, 4).toString("hex") === "504b0304" && buffer.includes("word/document.xml");
  if (!pdf && !docx) return res.status(400).json({ error: "Expected a valid PDF or DOCX resume." });
  const name = originalname.replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_").slice(0, 100) || "Resume";
  const id = createHash("sha256").update(buffer).digest("hex") + "--" + name + (pdf ? ".pdf" : ".docx");
  const { error } = await supabase!.storage.from(bucket).upload(id, buffer, {
    contentType: pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: false,
  });
  if (error) {
    if (/duplicate|already exists/i.test(error.message)) return res.status(409).json({ error: "Already uploaded." });
    throw error;
  }
  res.status(201).json({ id });
});

router.get("/:id", async (req, res) => {
  if (!fileKey.test(req.params.id)) return res.sendStatus(400);
  const { data, error } = await supabase!.storage.from(bucket).createSignedUrl(req.params.id, 120, { download: req.params.id.slice(66) });
  if (error) return res.status(404).json({ error: "Resume unavailable." });
  res.json({ url: data.signedUrl });
});

router.delete("/:id", async (req, res) => {
  if (!fileKey.test(req.params.id)) return res.sendStatus(400);
  const { data, error } = await supabase!.storage.from(bucket).remove([req.params.id]);
  if (error) throw error;
  if (!data?.length) return res.status(404).json({ error: "Resume not found." });
  res.json({ success: true });
});

export default router;

