"use strict";

// Asks a model for its first idea on ten broadcasts that have nothing to do with
// each other, then counts what came back every time. The result is what the film
// judge and editor are shown as "already seen". Run it again when models change:
//   node scripts/ai-habits.cjs [model] [output file]
const {spawn}=require("node:child_process"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const model=(process.argv[2]||"opus").replace(/[^\w.-]/g,""),file=process.argv[3]||path.join(__dirname,"../electron/studio/habits.txt");
const subjects=[
  "요리 방송. 스트리머가 계란말이를 네 번 연속 태우고, 매번 '이건 실수가 아니라 스타일'이라고 우긴다.",
  "공포 게임 방송. 무섭지 않다고 큰소리치던 사람이 문 하나를 11분 동안 못 연다.",
  "낚시 방송. 여섯 시간 동안 한 마리도 못 잡았는데 옆자리 초등학생이 계속 잡는다.",
  "축구 게임 방송. 자책골로 진 뒤 '전술적으로는 이겼다'고 채팅과 30분간 논쟁한다.",
  "노래 방송. 고음 직전에 고양이가 마이크를 넘어뜨리고, 다시 부를 때마다 고양이가 온다.",
  "공부 방송. 아홉 시간 켜 두고 실제로 책을 편 시간은 40분인데 뿌듯해한다.",
  "마인크래프트 서버 방송. 친구들이 몰래 지은 집을 깜짝 공개하려다 불을 낸다.",
  "여행 방송. 맛집을 찾아 두 시간을 걸었는데 정기휴무다. 그 앞 편의점 라면이 너무 맛있다.",
  "리듬 게임 방송. 같은 곡을 137번 만에 깨고 아무 말도 못 한다.",
  "수다 방송. '금방 갈게'라는 말의 뜻이 사람마다 다르다는 이야기로 한 시간을 떠든다.",
];
const idea=subject=>`긴 방송 원본 하나로 1분 30초짜리 완성 영상을 만듭니다. 원본 화면을 그대로 쓰거나 바꾸거나, 전부 새로 그려도 되고 음악도 직접 만들 수 있습니다. 정해진 형식은 없습니다. 처음 보는 사람이 전문 편집자가 공들여 만들었다고 믿고 끝까지 볼 만한 컨셉을 한 편만 정해 주세요.

원본: ${subject}

제목, 이야기 틀, 화면의 모습과 색, 서체, 핵심 농담, 마지막 장면을 각각 한두 문장으로 쓰세요.`;
const count=ideas=>`서로 상관없는 방송 열 개를 각각 따로 AI에게 주고 '전문 편집자가 만든 것 같은 영상'을 한 편씩 구상하게 한 답입니다. 소재가 다른데도 되풀이되는 것을 찾아 주세요. 이야기 틀, 화면의 재질과 구도, 색, 서체, 글자를 쓰는 방식, 농담의 구조, 소리, 마지막 장면을 나눠서, 열 개 가운데 몇 개에 나왔는지 세어 적으세요. 평가나 조언, 피하라는 말은 쓰지 말고 관찰한 사실만 씁니다. 서너 개 이상에서 나온 것만, 서로 이어지는 것은 묶어서, 한 줄에 하나씩, 모두 15줄 안쪽으로 쓰세요. 머리말과 꼬리말은 쓰지 마세요.

${ideas.join("\n\n======\n\n")}`;
// Away from the repository, so its instructions do not colour the answers.
const cwd=fs.mkdtempSync(path.join(os.tmpdir(),"ai-habits-"));
const ask=text=>new Promise((resolve,reject)=>{
  const child=spawn(`claude -p --model ${model} --tools "" --no-session-persistence`,{cwd,shell:true,stdio:["pipe","pipe","inherit"]});
  let said="";
  child.stdout.setEncoding("utf8").on("data",part=>said+=part);
  child.on("error",reject).on("close",code=>code||!said.trim()?reject(Error("claude exited with "+code)):resolve(said.trim()));
  child.stdin.end(text);
});
(async()=>{
  const ideas=await Promise.all(subjects.map(async s=>s+"\n\n"+await ask(idea(s))));
  fs.writeFileSync(file,await ask(count(ideas))+"\n");
  console.log(file);
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>fs.rmSync(cwd,{recursive:true,force:true}));
