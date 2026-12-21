// The fixed document slots on /docs and /board/documents.
// Rows in competition_documents are created from this list when missing (existing rows are never changed).

const DOCS = [
  { key: "project", section: "general", title: "เอกสารโครงการ", description: "รายละเอียดโครงการ Robo Challenge League" },
  { key: "invitation", section: "general", title: "จดหมายเชิญเข้าร่วมการแข่งขัน", description: "จดหมายเชิญอย่างเป็นทางการสำหรับสถาบันการศึกษา" },
  { key: "general_rules", section: "general", title: "กติกาทั่วไป", description: "กฎ กติกา และเกณฑ์การให้คะแนนสำหรับการแข่งขันทุกรุ่น" },
];
[
  ["beginner", "Beginner"],
  ["intermediate", "Intermediate"],
  ["advance", "Advance"],
].forEach(([tier, label]) => {
  DOCS.push({ key: "rules_" + tier, section: tier, title: "กติกาการแข่งขัน — " + label, description: "กฎ กติกา และเกณฑ์การให้คะแนน รุ่น " + label });
  DOCS.push({ key: "build_" + tier, section: tier, title: "วิธีต่อตัวภารกิจ — " + label, description: "คู่มือการประกอบชิ้นส่วนภารกิจ รุ่น " + label });
});

// files shipped in public/docs from the first round: shown on /docs until a file is uploaded in the back office
const FALLBACK = {
  project: "/docs/โครงการROBO CHALLENGE LEAGUE 2026.pdf",
  invitation: "/docs/หนังสือเชิญแข่งขันหุ่นยนต์RCL2026.pdf",
  general_rules: "/docs/กติกาทั่วไป 2026.pdf",
  rules_beginner: "/docs/กติกา Beginner 2026.pdf",
  rules_intermediate: "/docs/กติกา Intermediate 2026.pdf",
};

let seeded = null;
function ensureDocRows(query) {
  if (!seeded) {
    seeded = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS competition_documents (
          doc_key VARCHAR(50) PRIMARY KEY,
          section VARCHAR(30) NOT NULL,
          title TEXT NOT NULL,
          description TEXT,
          file_url TEXT,
          public_id TEXT,
          original_name TEXT,
          file_size INTEGER,
          sort_order INTEGER,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        )`);
      for (let i = 0; i < DOCS.length; i++) {
        const d = DOCS[i];
        await query(
          `INSERT INTO competition_documents (doc_key, section, title, description, sort_order)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT (doc_key) DO NOTHING`,
          [d.key, d.section, d.title, d.description, i + 1],
        );
      }
    })().catch((e) => {
      seeded = null;
      throw e;
    });
  }
  return seeded;
}

module.exports = { DOCS, FALLBACK, ensureDocRows };
