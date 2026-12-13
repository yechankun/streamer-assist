const { timecode } = require("./timecode.cjs");
const { sessionTimeLabel } = require("./session-label.mjs");

function editorTimelineDialog(session) {
  const stamp = sessionTimeLabel(session);
  return {
    title: "시간표만 저장 · " + stamp,
    defaultPath: "edit-timeline-" + stamp.replace(" ", "-").replaceAll(":", "") + ".md",
    filters: [{ name: "편집용 시간표 (Markdown)", extensions: ["md"] }],
  };
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : "—";
}

// Recreate timecodes from offsets. Never copy a stored label, timecode,
// identity, reaction sample or other free text into the editor's file.
function editorTimeline(markers) {
  if (!markers?.length) throw Error("시간표에 저장할 마커가 없습니다.");
  if (markers.some(marker => !Number.isFinite(marker?.at)))
    throw Error("마커 시점을 확인할 수 없어 시간표를 저장하지 못했습니다.");
  const lines = [
    "# 편집용 시간표",
    "",
    "방송 시작 기준입니다. 클립 시작 후보는 마커보다 최대 15초 앞선 시점입니다.",
    "",
    "| 마커 시점 | 클립 시작 후보 | 10초간 채팅 수 | 참여자 수 | 평소 대비 |",
    "| --- | --- | ---: | ---: | ---: |",
  ];
  for (const { at, evidence } of [...markers].sort((a, b) => a.at - b.at)) {
    const start = at < 0 ? at - 15000 : Math.max(0, at - 15000);
    const ratio = Number.isFinite(evidence?.ratio) && evidence.ratio >= 0 ? evidence.ratio + "배" : "—";
    lines.push(`| ${timecode(at, true)} | ${timecode(start, true)} | ${count(evidence?.messages)} | ${count(evidence?.unique)} | ${ratio} |`);
  }
  return lines.join("\n") + "\n";
}

module.exports = { editorTimelineDialog, editorTimeline };
