import { readFileSync } from "node:fs";
import { createDatabase, transaction, bumpRevision } from "../lib/server/database.ts";
import { provisionOwner } from "./bootstrap-admin.mjs";

const marker = "qa_3025_synthetic_fixture";
const filename = "/data/church.sqlite";
if (process.env.CHURCH_QA_EVAL !== "1" || process.env.CHURCH_DATA_DIR !== "/data") {
  throw new Error("This script is restricted to the dedicated QA volume.");
}
process.umask(0o077);
const markerRow = db => db.prepare("SELECT value FROM meta WHERE key=?").get(marker)?.value;
const db = createDatabase(filename);
try {
  const fixtureState = markerRow(db);
  if (fixtureState === 2) {
    console.log("QA seed already present; existing accounts and records were preserved.");
  } else {
    const { username, password } = JSON.parse(readFileSync(0, "utf8"));
    const owner = db.prepare("SELECT id,username FROM users WHERE grade=1").get();
    if (fixtureState !== 1 && db.prepare(
      "SELECT 1 FROM users UNION ALL SELECT 1 FROM rooms UNION ALL SELECT 1 FROM records LIMIT 1",
    ).get()) throw new Error("The QA fixture will not write to a populated, unmarked database.");
    if (db.prepare("SELECT 1 FROM rooms UNION ALL SELECT 1 FROM records LIMIT 1").get() || (owner && owner.username !== username)) {
      throw new Error("The unfinished QA database contains unexpected records.");
    }
    if (!owner) {
      if (!password) throw new Error("Initial owner setup requires the private password via stdin.");
      db.prepare("INSERT OR IGNORE INTO meta(key,value) VALUES(?,1)").run(marker);
      await provisionOwner({ username, name: "테스트 관리자", password, confirmation: "CREATE_OWNER" }, filename);
    }
    const ownerId = db.prepare("SELECT id FROM users WHERE grade=1 AND username=? COLLATE NOCASE").get(username).id;
    transaction(db, () => {
      const at = new Date().toISOString();
      const roomId = "qa-synthetic-retreat";
      const room = {
        id: roomId, name: "[테스트] 가상 청년부 수련회", category: "retreat",
        date: "2027-02-19", endDate: "2027-02-20", dateLabel: "2027.02.19 ~ 2027.02.20",
        location: "", description: "행사비서 평가용 합성 행사입니다. 실제 교회나 참가자와 무관합니다.",
        otherDetail: "", status: "needsPreparation", pinned: false, icon: "수", dDay: "",
        lastChange: "합성 준비 데이터를 생성했습니다.", unreadChanges: 0, riskCount: 0,
        owner: "테스트 관리자", ownerId, createdAt: at, memberCount: 1,
      };
      db.prepare("INSERT INTO rooms(id,data_json) VALUES(?,?)").run(roomId, JSON.stringify(room));
      db.prepare("INSERT INTO room_visits(room_id,user_id,last_seen_at) VALUES(?,?,?)").run(roomId, ownerId, at);
      const insert = db.prepare("INSERT INTO records(key,owner_id,room_id,kind,data_json,updated_at) VALUES(?,?,?,?,?,?)");
      const event = { location: "", author: "테스트 관리자", lastEditor: "테스트 관리자", changeLog: "", memo: "" };
      insert.run(`preparation:${roomId}:events`, null, roomId, "events", JSON.stringify({ version: 1, items: [
        { ...event, id: "qa-opening", title: "가상 수련회 개회", date: room.date, time: "15:00", status: "confirmed" },
        { ...event, id: "qa-closing", title: "가상 마무리 모임", date: room.endDate, time: "", status: "candidate" },
      ] }), at);
      insert.run(`room-work-v1:${ownerId}:${roomId}:checklist`, ownerId, roomId, "checklist", JSON.stringify({ version: 1, items: [
        { id: "qa-purpose", title: "수련회 목적 정리", owner: "", due: "", memo: "", status: "done" },
        { id: "qa-survey", title: "참가 설문 배포 준비", owner: "", due: "", memo: "", status: "inProgress" },
        { id: "qa-lodging", title: "숙소 정원 확인", owner: "", due: "", memo: "", status: "needsReview" },
      ] }), at);
      db.prepare("INSERT INTO meta(key,value) VALUES('rooms_revision',1) ON CONFLICT(key) DO UPDATE SET value=value+1").run();
      db.prepare("UPDATE meta SET value=2 WHERE key=?").run(marker);
      bumpRevision(db);
    });
    console.log("QA owner and synthetic retreat prepared.");
  }
} finally {
  db.close();
}
