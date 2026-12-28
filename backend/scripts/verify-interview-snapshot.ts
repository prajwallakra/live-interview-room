import "dotenv/config";
import mongoose, { mongo } from "mongoose";
import * as Y from "yjs";
import { connectDB } from "../src/shared/database/database.js";
import { LiveDocument, MAX_STATE } from "../src/modules/live-collaboration/services/document.js";

const title = "test-timer-1";
const marker = "FEATURE5-PERSISTENCE-TEST-2026";

async function verify() {
  await connectDB();
  // Native collection access avoids model initialization, index creation and schema casting.
  const rows = await mongoose.connection.getClient().db("live_interview_room")
    .collection("interviews")
    .find({ title, status: "ended" }, {
      projection: { _id: 0, codeSnapshot: 1, snapshotRevision: 1, programmingLanguage: 1 },
      readConcern: { level: "majority" },
    })
    .limit(2).toArray();
  const [row] = rows;
  if (!row || rows.length !== 1) {
    console.error(row ? "Multiple ended interviews match this title." : "No matching ended interview.");
    process.exitCode = 1;
    return;
  }

  const { codeSnapshot, snapshotRevision, programmingLanguage } = row;
  if (!(codeSnapshot instanceof mongo.Binary) || codeSnapshot.sub_type !== 0 ||
      !codeSnapshot.length() || codeSnapshot.length() > MAX_STATE ||
      !Number.isSafeInteger(snapshotRevision) || snapshotRevision < 1) {
    console.error("Missing or invalid snapshot or revision.");
    process.exitCode = 1;
    return;
  }

  // Use the production restore path. LiveDocument keeps its Y.Doc private,
  // so read the restored state through its public Yjs snapshot method.
  const restored = new LiveDocument(programmingLanguage, codeSnapshot.value());
  const view = new Y.Doc();
  try {
    Y.applyUpdate(view, restored.snapshot());
    const code = view.getText("code").toString();
    const found = code.includes(marker);
    console.log("Interview:", title);
    console.log("Revision:", snapshotRevision);
    console.log("Marker:", marker, found ? "FOUND" : "NOT FOUND");
    console.log("Recovered code:");
    console.log(code);
    if (!found || snapshotRevision !== 103) process.exitCode = 1;
  } finally {
    view.destroy();
    restored.destroy();
  }
}

verify().finally(() => mongoose.disconnect()).catch(() => {
  // Driver errors can include connection details.
  console.error("Snapshot verification failed during connection, read, restoration or disconnect.");
  process.exitCode = 1;
});
