
/* YKS Öğrenci Platformu (Local-first)
   - Konu takibi (TYT/AYT)
   - Günlük soru kaydı + doğruluk
   - Notlar
   - Offline “AI” analiz (kural tabanlı)
   - Yedek/İçeri aktar
*/
const $ = (q, el=document) => el.querySelector(q);
const $$ = (q, el=document) => Array.from(el.querySelectorAll(q));

const STORAGE_KEY = "yks_platform_v2";
const TOPICS_IMPORT_KEY = "yks_topics_import_v1";

/* ---------- State ---------- */
let state = null;
let ui = {
  activeView: "dashboard",
  activeExam: "TYT",
  selectedSubject: null,
  selectedTopicId: null,
  charts: {}
};

function todayISO(){
  const d = new Date();
  const pad = n => String(n).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}
function daysBetween(aISO, bISO){
  const a = new Date(aISO+"T00:00:00");
  const b = new Date(bISO+"T00:00:00");
  return Math.round((b-a)/(1000*60*60*24));
}
function clamp(n, a, b){ return Math.max(a, Math.min(b, n)); }
function uid(){ return Math.random().toString(16).slice(2)+Date.now().toString(16); }

/* ---------- Load / Save + Migration ---------- */
async function loadDefault(){
  const res = await fetch("data.default.json", {cache:"no-store"});
  return await res.json();
}

function migrateIfNeeded(raw){
  // v1 -> v2 migration (supports old "subjects" array from previous site)
  if (!raw) return null;
  if (raw.version === 2) return raw;

  // old format: { subjects:[{name, topics:[{name,status,notes,last,tier}]}], days_to_exam }
  if (raw.subjects && Array.isArray(raw.subjects)){
    const v2 = {
      version: 2,
      generated_at: new Date().toISOString().slice(0,10),
      settings: {
        theme: "dark",
        examDate: null,
        goals: { totalQuestions: 30000, minDailyQuestions: 120 }
      },
      topics: { TYT: {}, AYT: {} },
      practice: [],
      notes: []
    };

    // Put all old subjects under TYT
    raw.subjects.forEach(s=>{
      const name = s.name;
      v2.topics.TYT[name] = (s.topics||[]).map(t=>({
        id: uid(),
        name: t.name,
        status: t.status || "not_started",
        priority: "mid",
        plan: "",
        note: t.notes || "",
        last: t.last || "",
        reminder: ""
      }));
    });

    // ensure common subjects exist
    const ensure = (obj, key) => { if (!obj[key]) obj[key] = []; };
    ["Matematik","Türkçe","Fizik","Kimya","Biyoloji","Tarih","Coğrafya","Felsefe"].forEach(k=>ensure(v2.topics.TYT,k));
    ["Matematik","Fizik","Kimya","Biyoloji","Edebiyat","Tarih","Coğrafya","Felsefe"].forEach(k=>ensure(v2.topics.AYT,k));
    return v2;
  }

  // unknown -> just wrap
  raw.version = 2;
  return raw;
}

async function loadState(){
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw){
    try{
      const parsed = JSON.parse(raw);
      const migrated = migrateIfNeeded(parsed);
      return migrated;
    }catch(e){}
  }
  const d = await loadDefault();
  return d;
}
function saveState(){
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

/* ---------- Theme ---------- */
function applyTheme(){
  const theme = state.settings.theme || "dark";
  document.documentElement.setAttribute("data-theme", theme === "light" ? "light" : "dark");
  $("#btnTheme .icon").textContent = theme === "light" ? "☀" : "☾";
}
function toggleTheme(){
  state.settings.theme = (state.settings.theme === "light") ? "dark" : "light";
  applyTheme(); saveState();
}

/* ---------- Navigation ---------- */
function setView(view){
  ui.activeView = view;
  $$(".nav-item").forEach(b=>b.classList.toggle("active", b.dataset.view===view));
  $$(".view").forEach(v=>v.classList.toggle("active", v.id === `view-${view}`));
  if (view==="dashboard") renderDashboard();
  if (view==="topics") renderTopics();
  if (view==="practice") renderPractice();
  if (view==="notes") renderNotes();
  if (view==="ai") renderAI();
  if (view==="settings") renderSettings();
}

function setExam(exam){
  ui.activeExam = exam;
  $$("#view-topics .seg").forEach(b=>b.classList.toggle("active", b.dataset.exam===exam));
  renderTopics();
}

/* ---------- Helpers (data) ---------- */
function subjectsFor(exam){
  return Object.keys(state.topics[exam] || {});
}
function getSubjectTopics(exam, subject){
  return (state.topics?.[exam]?.[subject]) || [];
}
function allTopics(){
  const arr=[];
  ["TYT","AYT"].forEach(exam=>{
    subjectsFor(exam).forEach(sub=>{
      getSubjectTopics(exam, sub).forEach(t=>arr.push({exam, subject:sub, ...t}));
    });
  });
  return arr;
}

function practiceEntries(){
  return state.practice || [];
}
function notesEntries(){
  return state.notes || [];
}

/* ---------- Dashboard ---------- */
function calcCountdown(){
  const examDate = state.settings.examDate;
  if (!examDate) return null;
  const today = todayISO();
  return daysBetween(today, examDate);
}
function setCountdownUI(){
  const d = calcCountdown();
  $("#examCountdown").textContent = d==null ? "YKS: tarih yok" : `YKS: ${d} gün`;
}
function sumQuestionsByDate(dateISO){
  return practiceEntries()
    .filter(x=>x.date===dateISO)
    .reduce((a,b)=>a+(Number(b.total)||0),0);
}
function lastNDays(n){
  const out=[];
  const now = new Date();
  for (let i=n-1;i>=0;i--){
    const d = new Date(now);
    d.setDate(d.getDate()-i);
    const iso = d.toISOString().slice(0,10);
    out.push(iso);
  }
  return out;
}

function computeStreak(){
  // consecutive days with >0 questions OR note OR topic activity
  const entries = practiceEntries();
  const notes = notesEntries();
  const activityDates = new Set();
  entries.forEach(e=>activityDates.add(e.date));
  notes.forEach(n=>activityDates.add(n.date));
  allTopics().forEach(t=>{ if (t.last) activityDates.add(t.last); });

  let streak=0;
  let d = new Date();
  while(true){
    const iso = d.toISOString().slice(0,10);
    if (activityDates.has(iso)) { streak++; d.setDate(d.getDate()-1); }
    else break;
  }
  return streak;
}

function topicCompletion(){
  const t = allTopics();
  const total = t.length || 1;
  const done = t.filter(x=>x.status==="done").length;
  return {done, total, pct: Math.round((done/total)*100)};
}

function weekQuestions(){
  const dates = lastNDays(7);
  return dates.reduce((s, iso)=>s+sumQuestionsByDate(iso),0);
}

function buildWeakSubjects(){
  // compute per subject accuracy last 30 days
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate()-30);
  const map = new Map();
  for (const e of practiceEntries()){
    const d = new Date(e.date+"T00:00:00");
    if (d < cutoff) continue;
    const key = `${e.exam} • ${e.subject}`;
    const cur = map.get(key) || {correct:0,total:0};
    cur.correct += Number(e.correct)||0;
    cur.total += Number(e.total)||0;
    map.set(key, cur);
  }
  const rows = [];
  for (const [k,v] of map.entries()){
    const acc = v.total>0 ? (v.correct/v.total) : 0;
    rows.push({k, acc, total:v.total});
  }
  rows.sort((a,b)=>a.acc-b.acc);
  return rows.slice(0,5);
}

function pickFocusTopics(){
  // pick topics with priority high/mid and status not_started/in_progress/review + reminders coming soon
  const today = todayISO();
  const all = allTopics();
  const score = (t)=>{
    let s=0;
    if (t.priority==="high") s+=30;
    if (t.priority==="mid") s+=18;
    if (t.status==="not_started") s+=22;
    if (t.status==="in_progress") s+=16;
    if (t.status==="review") s+=20;
    if (t.reminder){
      const diff = daysBetween(today, t.reminder);
      if (diff<=0) s+=18;
      else if (diff<=2) s+=12;
      else if (diff<=7) s+=6;
    }
    // stale penalty: if last > 14 days ago, boost
    if (t.last){
      const diff = daysBetween(t.last, today);
      if (diff>=14) s+=10;
      if (diff>=30) s+=14;
    }
    return s;
  };
  const ranked = all
    .filter(t=>t.status!=="done")
    .map(t=>({t, s:score(t)}))
    .sort((a,b)=>b.s-a.s)
    .slice(0,6);
  return ranked.map(x=>x.t);
}

function renderDashboard(){
  setCountdownUI();

  // metrics
  const today = todayISO();
  const todayQ = sumQuestionsByDate(today);
  const weekQ = weekQuestions();
  const tc = topicCompletion();
  const streak = computeStreak();

  $("#mTodayQ").textContent = todayQ;
  $("#mWeekQ").textContent = weekQ;
  $("#mTopicsPct").textContent = `${tc.pct}%`;

  const daysLeft = calcCountdown();
  const goalTotal = Number(state.settings.goals?.totalQuestions || 30000);
  const minDaily = Number(state.settings.goals?.minDailyQuestions || 120);
  let target = "—";
  if (daysLeft!=null){
    const doneQ = practiceEntries().reduce((a,b)=>a+(Number(b.total)||0),0);
    const remaining = Math.max(0, goalTotal - doneQ);
    const perDay = Math.ceil(remaining / Math.max(1, daysLeft));
    target = Math.max(minDaily, perDay);
  }
  $("#mDailyTarget").textContent = target;

  $("#chipStreak").textContent = `🔥 Seri: ${streak}`;
  $("#chipWeek").textContent = `📈 7 gün: ${weekQ}`;

  // chart14
  const dates14 = lastNDays(14);
  const values14 = dates14.map(d=>sumQuestionsByDate(d));
  renderLineChart("chart14", dates14.map(s=>s.slice(5)), values14, "Soru");

  // exam split (weekly)
  const dates7 = lastNDays(7);
  let tyt=0, ayt=0;
  for (const d of dates7){
    for (const e of practiceEntries().filter(x=>x.date===d)){
      if (e.exam==="AYT") ayt+=Number(e.total)||0;
      else tyt+=Number(e.total)||0;
    }
  }
  renderDoughnut("chartExamSplit", ["TYT","AYT"], [tyt,ayt]);

  // weak subjects
  const weak = buildWeakSubjects();
  const weakBox = $("#weakList");
  weakBox.innerHTML = "";
  if (!weak.length){
    weakBox.innerHTML = `<div class="tiny">Henüz kayıt yok. Soru girişi yapınca burası dolar.</div>`;
  } else {
    weak.forEach(r=>{
      const pct = Math.round(r.acc*100);
      weakBox.insertAdjacentHTML("beforeend", `
        <div class="item" style="cursor:default">
          <div>
            <div class="t1">${escapeHtml(r.k)}</div>
            <div class="t2">Doğruluk: <b>${pct}%</b> • Toplam: ${r.total}</div>
          </div>
        </div>
      `);
    });
  }

  // focus list
  const focus = pickFocusTopics();
  const focusBox = $("#focusList");
  focusBox.innerHTML = "";
  if (!focus.length){
    focusBox.innerHTML = `<div class="tiny">Konu verisi yoksa Ayarlar → topics.json yükle.</div>`;
  } else {
    focus.slice(0,5).forEach(t=>{
      focusBox.insertAdjacentHTML("beforeend", `
        <div class="item" style="cursor:default">
          <div>
            <div class="t1">${escapeHtml(t.exam)} • ${escapeHtml(t.subject)}</div>
            <div class="t2">${escapeHtml(t.name)} • <span class="badge ${t.priority}">${priorityLabel(t.priority)}</span> <span class="badge ${statusBadgeClass(t.status)}">${statusLabel(t.status)}</span></div>
          </div>
        </div>
      `);
    });
  }
}

/* ---------- Charts ---------- */
function destroyChart(id){
  const c = ui.charts[id];
  if (c) { c.destroy(); ui.charts[id]=null; }
}
function renderLineChart(canvasId, labels, values, label){
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  ui.charts[canvasId] = new Chart(ctx, {
    type:"line",
    data:{
      labels,
      datasets:[{
        label,
        data: values,
        tension:.3,
        fill:true,
        borderWidth:2,
        pointRadius:2
      }]
    },
    options:{
      responsive:true,
      plugins:{legend:{display:false}},
      scales:{y:{beginAtZero:true, ticks:{precision:0}}}
    }
  });
}
function renderDoughnut(canvasId, labels, values){
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  ui.charts[canvasId] = new Chart(ctx, {
    type:"doughnut",
    data:{labels, datasets:[{data:values, borderWidth:1}]},
    options:{plugins:{legend:{position:"bottom"}}}
  });
}
function renderBar(canvasId, labels, values){
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  ui.charts[canvasId] = new Chart(ctx, {
    type:"bar",
    data:{labels, datasets:[{data:values, borderWidth:1}]},
    options:{plugins:{legend:{display:false}}, scales:{y:{beginAtZero:true}}}
  });
}

/* ---------- Topics ---------- */
function statusLabel(s){
  return ({
    not_started:"Başlamadım",
    in_progress:"Çalışıyorum",
    done:"Tamamladım",
    review:"Tekrar"
  })[s] || s;
}
function priorityLabel(p){
  return ({high:"Yüksek", mid:"Orta", low:"Düşük"})[p] || p;
}
function statusBadgeClass(s){
  if (s==="done") return "done";
  if (s==="in_progress") return "progress";
  if (s==="review") return "review";
  return "";
}

function ensureTopicIds(){
  ["TYT","AYT"].forEach(exam=>{
    for (const sub of subjectsFor(exam)){
      const arr = getSubjectTopics(exam, sub);
      arr.forEach(t=>{ if (!t.id) t.id = uid(); });
    }
  });
}

function fillSubjectSelect(){
  const sel = $("#subjectSelect");
  sel.innerHTML = "";
  subjectsFor(ui.activeExam).forEach(s=>{
    sel.insertAdjacentHTML("beforeend", `<option>${escapeHtml(s)}</option>`);
  });
  ui.selectedSubject = ui.selectedSubject || subjectsFor(ui.activeExam)[0] || null;
  if (ui.selectedSubject) sel.value = ui.selectedSubject;
}
function renderTopics(){
  ensureTopicIds();
  fillSubjectSelect();

  const exam = ui.activeExam;
  const subject = $("#subjectSelect").value;
  ui.selectedSubject = subject;

  const q = ($("#topicSearch").value || "").trim().toLowerCase();
  const statusF = $("#statusSelect").value;
  const prioF = $("#prioritySelect").value;

  const list = $("#topicList");
  list.innerHTML = "";

  const topics = getSubjectTopics(exam, subject);
  const filtered = topics.filter(t=>{
    const okQ = !q || (t.name||"").toLowerCase().includes(q);
    const okS = statusF==="all" || t.status===statusF;
    const okP = prioF==="all" || t.priority===prioF;
    return okQ && okS && okP;
  });

  if (!topics.length){
    list.innerHTML = `<div class="tiny">Bu derste konu listesi yok. Ayarlar → topics.json yükle.</div>`;
  } else if (!filtered.length){
    list.innerHTML = `<div class="tiny">Filtreye uyan konu yok.</div>`;
  } else {
    filtered.forEach(t=>{
      const badges = `
        <span class="badge ${t.priority}">${priorityLabel(t.priority)}</span>
        <span class="badge ${statusBadgeClass(t.status)}">${statusLabel(t.status)}</span>
      `;
      list.insertAdjacentHTML("beforeend", `
        <div class="topic-row" data-id="${t.id}">
          <div class="left">
            <div class="name">${escapeHtml(t.name)}</div>
            <div class="meta">
              ${badges}
              ${t.reminder ? `<span class="badge">⏰ ${escapeHtml(t.reminder)}</span>` : ""}
              ${t.last ? `<span class="badge">🕒 ${escapeHtml(t.last)}</span>` : ""}
            </div>
          </div>
          <div class="right small">›</div>
        </div>
      `);
    });
  }

  // keep selection if possible
  if (ui.selectedTopicId && topics.some(x=>x.id===ui.selectedTopicId)){
    selectTopic(ui.selectedTopicId);
  } else {
    // reset detail
    ui.selectedTopicId = null;
    $("#selTopicName").textContent="—";
  }
}

function selectTopic(id){
  ui.selectedTopicId = id;
  const exam = ui.activeExam;
  const subject = ui.selectedSubject;
  const topic = getSubjectTopics(exam, subject).find(t=>t.id===id);
  if (!topic) return;

  $("#selTopicName").textContent = topic.name;
  $("#topicStatus").value = topic.status || "not_started";
  $("#topicPriority").value = topic.priority || "mid";
  $("#topicPlan").value = topic.plan || "";
  $("#topicNote").value = topic.note || "";
  $("#topicLast").textContent = topic.last || "—";
  $("#topicReminder").value = topic.reminder || "";
}

function saveTopicDetail(){
  const exam = ui.activeExam;
  const subject = ui.selectedSubject;
  if (!ui.selectedTopicId) return;
  const arr = getSubjectTopics(exam, subject);
  const topic = arr.find(t=>t.id===ui.selectedTopicId);
  if (!topic) return;

  topic.status = $("#topicStatus").value;
  topic.priority = $("#topicPriority").value;
  topic.plan = $("#topicPlan").value.trim();
  topic.note = $("#topicNote").value.trim();
  topic.reminder = $("#topicReminder").value;
  topic.last = todayISO();
  saveState();
  renderTopics();
  renderDashboard();
}

function resetTopic(){
  const exam = ui.activeExam;
  const subject = ui.selectedSubject;
  if (!ui.selectedTopicId) return;
  const topic = getSubjectTopics(exam, subject).find(t=>t.id===ui.selectedTopicId);
  if (!topic) return;
  topic.status="not_started";
  topic.plan="";
  topic.note="";
  topic.reminder="";
  topic.last="";
  saveState();
  renderTopics();
  renderDashboard();
}

/* ---------- Practice ---------- */
function fillPracticeSelectors(){
  $("#pDate").value = $("#pDate").value || todayISO();
  // subject list depends on exam
  const exam = $("#pExam").value;
  const subSel = $("#pSubject");
  subSel.innerHTML="";
  subjectsFor(exam).forEach(s=>subSel.insertAdjacentHTML("beforeend", `<option>${escapeHtml(s)}</option>`));

  if (!subSel.value) subSel.value = subjectsFor(exam)[0] || "";

  fillTopicDropdown(exam, subSel.value);
}
function fillTopicDropdown(exam, subject){
  const tSel = $("#pTopic");
  tSel.innerHTML = `<option value="">(Seçme)</option>`;
  getSubjectTopics(exam, subject).forEach(t=>{
    tSel.insertAdjacentHTML("beforeend", `<option value="${t.id}">${escapeHtml(t.name)}</option>`);
  });
}

function addPractice(){
  const date = $("#pDate").value || todayISO();
  const exam = $("#pExam").value;
  const subject = $("#pSubject").value;
  const topicId = $("#pTopic").value || "";
  const total = clamp(Number($("#pTotal").value||0), 0, 1000000);
  const correct = clamp(Number($("#pCorrect").value||0), 0, total);
  const note = $("#pNote").value.trim();

  if (total<=0){
    toast("Toplam soru 0 olamaz.");
    return;
  }

  state.practice.unshift({
    id: uid(), date, exam, subject, topicId,
    total, correct, note
  });
  saveState();
  $("#pTotal").value=0; $("#pCorrect").value=0; $("#pNote").value="";
  renderPractice();
  renderDashboard();
}

function renderPractice(){
  fillPracticeSelectors();
  const list = $("#practiceList");
  list.innerHTML="";
  const entries = practiceEntries().slice(0,60);

  if (!entries.length){
    list.innerHTML = `<div class="tiny">Henüz kayıt yok. Soldan ekle.</div>`;
  } else {
    entries.forEach(e=>{
      const t = e.topicId ? findTopicById(e.topicId) : null;
      const acc = e.total ? Math.round((e.correct/e.total)*100) : 0;
      list.insertAdjacentHTML("beforeend", `
        <div class="item" data-id="${e.id}">
          <div>
            <div class="t1">${escapeHtml(e.date)} • ${escapeHtml(e.exam)} • ${escapeHtml(e.subject)} • <b>${e.total}</b> soru</div>
            <div class="t2">Doğru: ${e.correct} (${acc}%) ${t ? "• " + escapeHtml(t.name) : ""} ${e.note ? "• " + escapeHtml(e.note) : ""}</div>
          </div>
          <div class="right"><span class="badge">${acc}%</span></div>
        </div>
      `);
    });
  }

  // accuracy trend chart
  const dates = lastNDays(30);
  const daily = dates.map(d=>{
    const rows = practiceEntries().filter(x=>x.date===d);
    const total = rows.reduce((a,b)=>a+(Number(b.total)||0),0);
    const correct = rows.reduce((a,b)=>a+(Number(b.correct)||0),0);
    const acc = total>0 ? (correct/total)*100 : null;
    return acc;
  });

  // 7-day moving avg
  const ma = daily.map((v,i)=>{
    let s=0,c=0;
    for (let k=i-6;k<=i;k++){
      if (k<0) continue;
      if (daily[k]==null) continue;
      s += daily[k]; c++;
    }
    return c? (s/c): null;
  });

  destroyChart("chartAcc");
  const ctx = document.getElementById("chartAcc");
  ui.charts["chartAcc"] = new Chart(ctx, {
    type:"line",
    data:{
      labels: dates.map(s=>s.slice(5)),
      datasets:[{
        label:"% doğruluk",
        data: ma,
        spanGaps:true,
        tension:.25,
        borderWidth:2,
        pointRadius:2
      }]
    },
    options:{
      plugins:{legend:{display:false}},
      scales:{y:{beginAtZero:true, suggestedMax:100}}
    }
  });
}

function findTopicById(id){
  for (const t of allTopics()){
    if (t.id===id) return t;
  }
  return null;
}

function editPractice(id){
  const e = state.practice.find(x=>x.id===id);
  if (!e) return;
  openModal("Kayıt Düzenle", `
    <div class="form">
      <div class="row split">
        <div><label>Tarih</label><input type="date" id="mDate" value="${escapeAttr(e.date)}"></div>
        <div><label>Exam</label>
          <select id="mExam">
            <option ${e.exam==="TYT"?"selected":""}>TYT</option>
            <option ${e.exam==="AYT"?"selected":""}>AYT</option>
          </select>
        </div>
      </div>
      <div class="row split">
        <div><label>Ders</label><input id="mSub" value="${escapeAttr(e.subject)}"></div>
        <div><label>Toplam</label><input type="number" id="mTotal" value="${e.total}"></div>
      </div>
      <div class="row split">
        <div><label>Doğru</label><input type="number" id="mCorrect" value="${e.correct}"></div>
        <div><label>Not</label><input id="mNote" value="${escapeAttr(e.note||"")}"></div>
      </div>
    </div>
  `, [
    {text:"Sil", className:"btn danger", onClick:()=>{ deletePractice(id); closeModal(); }},
    {text:"Kaydet", className:"btn primary", onClick:()=>{
      e.date=$("#mDate").value;
      e.exam=$("#mExam").value;
      e.subject=$("#mSub").value.trim() || e.subject;
      e.total = clamp(Number($("#mTotal").value||e.total),0,1000000);
      e.correct = clamp(Number($("#mCorrect").value||e.correct),0,e.total);
      e.note = $("#mNote").value.trim();
      saveState(); closeModal(); renderPractice(); renderDashboard();
    }}
  ]);
}
function deletePractice(id){
  state.practice = state.practice.filter(x=>x.id!==id);
  saveState();
  renderPractice(); renderDashboard();
}

/* ---------- Notes ---------- */
function renderNotes(){
  $("#nDate").value = $("#nDate").value || todayISO();
  const list = $("#noteList");
  list.innerHTML="";

  const notes = notesEntries().slice().sort((a,b)=>b.date.localeCompare(a.date));
  if (!notes.length){
    list.innerHTML=`<div class="tiny">Henüz not yok. Soldan ekle.</div>`;
  } else {
    notes.slice(0,80).forEach(n=>{
      list.insertAdjacentHTML("beforeend", `
        <div class="item" data-date="${n.date}">
          <div>
            <div class="t1">${escapeHtml(n.date)} • ${moodLabel(n.mood)}</div>
            <div class="t2">${escapeHtml((n.text||"").slice(0,90))}${(n.text||"").length>90?"…":""}</div>
          </div>
          <div class="right"><span class="badge">›</span></div>
        </div>
      `);
    });
  }
  loadNote($("#nDate").value);
}
function moodLabel(m){
  return ({great:"🙂 çok iyi", good:"🙂 iyi", ok:"😐 orta", low:"😕 düşük"})[m] || m;
}
function loadNote(date){
  const n = state.notes.find(x=>x.date===date);
  $("#nMood").value = n?.mood || "ok";
  $("#nText").value = n?.text || "";
}
function saveNote(){
  const date = $("#nDate").value || todayISO();
  const mood = $("#nMood").value;
  const text = $("#nText").value.trim();
  const existing = state.notes.find(x=>x.date===date);
  if (existing){
    existing.mood=mood; existing.text=text;
  } else {
    state.notes.push({date,mood,text});
  }
  saveState();
  renderNotes(); renderDashboard();
  toast("Not kaydedildi.");
}
function deleteNote(){
  const date = $("#nDate").value || todayISO();
  state.notes = state.notes.filter(x=>x.date!==date);
  saveState();
  renderNotes(); renderDashboard();
  toast("Not silindi.");
}

/* ---------- AI (offline) ---------- */
function computeSubjectAccuracy(){
  const map = new Map();
  for (const e of practiceEntries()){
    const key = `${e.exam} • ${e.subject}`;
    const cur = map.get(key) || {correct:0,total:0};
    cur.correct += Number(e.correct)||0;
    cur.total += Number(e.total)||0;
    map.set(key, cur);
  }
  const rows = [];
  for (const [k,v] of map.entries()){
    const acc = v.total ? (v.correct/v.total)*100 : 0;
    rows.push({k, acc, total:v.total});
  }
  rows.sort((a,b)=>a.acc-b.acc);
  return rows;
}
function computeTopicDoneBySubject(){
  const out = [];
  ["TYT","AYT"].forEach(exam=>{
    subjectsFor(exam).forEach(sub=>{
      const topics = getSubjectTopics(exam, sub);
      const total = topics.length;
      if (!total) return;
      const done = topics.filter(t=>t.status==="done").length;
      out.push({k:`${exam} • ${sub}`, pct: (done/total)*100});
    });
  });
  out.sort((a,b)=>b.pct-a.pct);
  return out;
}
function aiSummaryText(){
  const daysLeft = calcCountdown();
  const totalQ = practiceEntries().reduce((a,b)=>a+(Number(b.total)||0),0);
  const weekQ = weekQuestions();
  const streak = computeStreak();
  const tc = topicCompletion();

  const goals = state.settings.goals || {totalQuestions:30000, minDailyQuestions:120};
  const remaining = Math.max(0, (Number(goals.totalQuestions)||0) - totalQ);
  let perDay = null;
  if (daysLeft!=null) perDay = Math.ceil(remaining / Math.max(1, daysLeft));
  const dailyTarget = perDay!=null ? Math.max(Number(goals.minDailyQuestions||0), perDay) : Number(goals.minDailyQuestions||0);

  const accRows = computeSubjectAccuracy();
  const weak = accRows.filter(r=>r.total>=30).slice(0,4); // only if enough data

  let msg = "";
  msg += `• Toplam soru: **${totalQ}**\\n`;
  msg += `• Son 7 gün: **${weekQ}** soru\\n`;
  msg += `• Seri: **${streak}** gün\\n`;
  msg += `• Konu tamamlanma: **${tc.done}/${tc.total} (${tc.pct}%)**\\n\\n`;

  if (daysLeft==null){
    msg += `🔧 **Sınav tarihini Ayarlar'dan gir** → tempo hesaplayayım.\\n\\n`;
  } else {
    msg += `⏳ Kalan gün: **${daysLeft}**\\n`;
    msg += `🎯 Önerilen tempo: günde **${dailyTarget}** soru (hedef: ${goals.totalQuestions})\\n\\n`;
  }

  if (!practiceEntries().length){
    msg += `Başlamak için: Bugün en az **${goals.minDailyQuestions}** soru gir, sonra doğruluklara göre “zayıf ders” çıkarayım.\\n`;
    return msg;
  }

  if (weak.length){
    msg += `⚠️ **Zayıf dersler (doğruluk)**\\n`;
    weak.forEach(w=>{
      msg += `- ${w.k}: **${Math.round(w.acc)}%** (n=${w.total})\\n`;
    });
    msg += `\\n`;
  } else {
    msg += `Not: Daha iyi “zayıf ders” analizi için her dersten en az ~30 soru kaydı biriksin.\\n\\n`;
  }

  const focus = pickFocusTopics().slice(0,5);
  if (focus.length){
    msg += `✅ **Önerilen odak (konu)**\\n`;
    focus.forEach(t=>{
      msg += `- ${t.exam} • ${t.subject} — ${t.name}\\n`;
    });
    msg += `\\n`;
  }

  // note trend
  const notes = notesEntries().slice().sort((a,b)=>b.date.localeCompare(a.date)).slice(0,7);
  const lowMood = notes.filter(n=>n.mood==="low").length;
  if (notes.length && lowMood>=3){
    msg += `🧠 Son 7 notta “düşük” ruh hali fazla. Tempo iyi ama **uyku + küçük ödül + kısa yürüyüş** eklemek performansı artırır.\\n`;
  }

  msg += `\\nİpucu: “Konu Takibi”nde bitirdiklerini işaretledikçe AI planın daha isabetli olur.`;
  return msg;
}
function generate7DayPlan(){
  const days = ["Pzt","Sal","Çar","Per","Cum","Cmt","Paz"];
  const focus = pickFocusTopics();
  const weak = computeSubjectAccuracy().filter(r=>r.total>=20).slice(0,3).map(r=>r.k);

  const plan = [];
  for (let i=0;i<7;i++){
    const t = focus[i % Math.max(1, focus.length)];
    const w = weak[i % Math.max(1, weak.length)];
    const blocks = [];
    if (t){
      blocks.push(`Konu: ${t.exam} • ${t.subject} — ${t.name} (1 konu anlatım + 60-120 soru)`);
    } else {
      blocks.push(`Konu: 1 ders seç (45-90 dk anlatım + 60 soru)`);
    }
    if (w){
      blocks.push(`Zayıf ders: ${w} (30-60 soru, yanlış analizi)`);
    }
    blocks.push(`Paragraf / okuma: 30-60 dk (kalite + hız)`);
    blocks.push(`Deneme: 1 mini deneme veya 60 dk karma test`);
    plan.push({day: days[i], items: blocks});
  }
  return plan;
}

function renderAI(){
  setCountdownUI();
  $("#aiSummary").innerHTML = mdToHtml(aiSummaryText());
  const daysLeft = calcCountdown();
  $("#aiDaysLeft").textContent = daysLeft==null ? "—" : String(daysLeft);

  const goals = state.settings.goals || {totalQuestions:30000, minDailyQuestions:120};
  const totalQ = practiceEntries().reduce((a,b)=>a+(Number(b.total)||0),0);
  const remaining = Math.max(0, (Number(goals.totalQuestions)||0) - totalQ);
  let qPerDay = "—";
  if (daysLeft!=null){
    qPerDay = String(Math.max(Number(goals.minDailyQuestions||0), Math.ceil(remaining / Math.max(1, daysLeft))));
  }
  $("#aiQPerDay").textContent = qPerDay;

  // subject acc chart
  const accRows = computeSubjectAccuracy().slice().sort((a,b)=>b.acc-a.acc);
  const top = accRows.slice(0,10);
  renderBar("chartSubjectAcc", top.map(x=>x.k), top.map(x=>Math.round(x.acc)));

  // topic done chart
  const doneRows = computeTopicDoneBySubject().slice(0,10);
  renderBar("chartTopicDone", doneRows.map(x=>x.k), doneRows.map(x=>Math.round(x.pct)));

  // plan
  const plan = generate7DayPlan();
  $("#aiPlan").innerHTML = plan.map(p=>`
    <div class="plan-day">
      <div class="d">${p.day}</div>
      <div class="c">${p.items.map(x=>"• "+escapeHtml(x)).join("<br>")}</div>
    </div>
  `).join("");
}

/* ---------- Settings + Import/Export ---------- */
function renderSettings(){
  $("#examDate").value = state.settings.examDate || "";
  $("#goalTotalQ").value = state.settings.goals?.totalQuestions ?? 30000;
  $("#goalMinQ").value = state.settings.goals?.minDailyQuestions ?? 120;
}

function exportJSON(){
  const blob = new Blob([JSON.stringify(state, null, 2)], {type:"application/json"});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `yks-platform-backup-${todayISO()}.json`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href), 800);
}

function importJSON(file){
  const reader = new FileReader();
  reader.onload = ()=>{
    try{
      const parsed = JSON.parse(String(reader.result||"{}"));
      state = migrateIfNeeded(parsed);
      ensureTopicIds();
      saveState();
      bootUI();
      toast("Yedek içeri aktarıldı.");
    }catch(e){
      toast("JSON okunamadı.");
    }
  };
  reader.readAsText(file);
}

function importTopicsJSON(file){
  const reader = new FileReader();
  reader.onload = ()=>{
    try{
      const parsed = JSON.parse(String(reader.result||"{}"));
      const topics = parsed.topics || parsed;
      // expected: { topics:{ TYT:{Subject:[{name,priority}]}, AYT:{...}}}
      const byExam = topics.topics ? topics.topics : topics;
      ["TYT","AYT"].forEach(exam=>{
        if (!byExam[exam]) return;
        if (!state.topics[exam]) state.topics[exam] = {};
        for (const [sub, arr] of Object.entries(byExam[exam])){
          state.topics[exam][sub] = (arr||[]).map(x=>({
            id: uid(),
            name: x.name || String(x),
            status: "not_started",
            priority: x.priority || "mid",
            plan: x.plan || "",
            note: x.note || "",
            last: "",
            reminder: ""
          }));
        }
      });
      saveState();
      toast("Konu verisi güncellendi.");
      renderTopics(); renderDashboard(); renderAI();
    }catch(e){
      toast("topics.json okunamadı.");
    }
  };
  reader.readAsText(file);
}

function wipeAll(){
  openModal("Emin misin?", `
    <div class="tiny">Bu işlem tüm verileri siler. Geri alamazsın. Önce yedek almanı öneririm.</div>
  `, [
    {text:"Vazgeç", className:"btn", onClick:closeModal},
    {text:"Sıfırla", className:"btn danger", onClick:()=>{
      localStorage.removeItem(STORAGE_KEY);
      location.reload();
    }}
  ]);
}

/* ---------- Modal + Toast ---------- */
function openModal(title, bodyHtml, actions=[]){
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = bodyHtml;
  const a = $("#modalActions"); a.innerHTML="";
  actions.forEach(act=>{
    const b = document.createElement("button");
    b.className = act.className || "btn";
    b.textContent = act.text;
    b.onclick = act.onClick;
    a.appendChild(b);
  });
  $("#modal").classList.add("show");
}
function closeModal(){ $("#modal").classList.remove("show"); }
function toast(text){
  const t = document.createElement("div");
  t.textContent = text;
  t.style.position="fixed";
  t.style.left="50%"; t.style.bottom="18px";
  t.style.transform="translateX(-50%)";
  t.style.padding="10px 12px";
  t.style.borderRadius="14px";
  t.style.background="rgba(0,0,0,.65)";
  t.style.border="1px solid rgba(255,255,255,.14)";
  t.style.color="white";
  t.style.zIndex="999";
  t.style.fontSize="12px";
  document.body.appendChild(t);
  setTimeout(()=>{ t.style.opacity="0"; t.style.transition="opacity .25s ease"; }, 1200);
  setTimeout(()=>t.remove(), 1600);
}

/* ---------- Misc ---------- */
function escapeHtml(s){
  return String(s??"").replace(/[&<>"']/g, m=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;" }[m]));
}
function escapeAttr(s){ return escapeHtml(s).replace(/"/g,"&quot;"); }

// minimal markdown (**, \n)
function mdToHtml(md){
  let html = escapeHtml(md);
  html = html.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  html = html.replace(/\n/g, "<br>");
  return html;
}

/* ---------- Boot ---------- */
function wireEvents(){
  // nav
  $$(".nav-item").forEach(b=>b.addEventListener("click", ()=>setView(b.dataset.view)));

  // theme
  $("#btnTheme").addEventListener("click", toggleTheme);

  // topics toolbar
  $$("#view-topics .seg").forEach(b=>b.addEventListener("click", ()=>setExam(b.dataset.exam)));
  $("#subjectSelect").addEventListener("change", ()=>{ ui.selectedTopicId=null; renderTopics(); });
  $("#topicSearch").addEventListener("input", ()=>renderTopics());
  $("#statusSelect").addEventListener("change", ()=>renderTopics());
  $("#prioritySelect").addEventListener("change", ()=>renderTopics());

  $("#topicList").addEventListener("click", (e)=>{
    const row = e.target.closest(".topic-row");
    if (!row) return;
    selectTopic(row.dataset.id);
  });
  $("#btnSaveTopic").addEventListener("click", saveTopicDetail);
  $("#btnResetTopic").addEventListener("click", resetTopic);

  // practice
  $("#pExam").addEventListener("change", fillPracticeSelectors);
  $("#pSubject").addEventListener("change", ()=>fillTopicDropdown($("#pExam").value, $("#pSubject").value));
  $("#btnAddPractice").addEventListener("click", addPractice);
  $("#btnAutoToday").addEventListener("click", ()=>$("#pDate").value=todayISO());
  $("#practiceList").addEventListener("click", (e)=>{
    const row = e.target.closest(".item");
    if (!row) return;
    editPractice(row.dataset.id);
  });

  // notes
  $("#nDate").addEventListener("change", ()=>loadNote($("#nDate").value));
  $("#btnSaveNote").addEventListener("click", saveNote);
  $("#btnDeleteNote").addEventListener("click", deleteNote);
  $("#noteList").addEventListener("click", (e)=>{
    const row = e.target.closest(".item");
    if (!row) return;
    const date = row.dataset.date;
    $("#nDate").value = date;
    loadNote(date);
  });

  // AI
  $("#btnRunAI").addEventListener("click", ()=>{ renderAI(); toast("Analiz güncellendi."); });
  $("#btnGenPlan").addEventListener("click", ()=>{ renderAI(); toast("Plan üretildi."); });

  // settings
  $("#btnSaveExam").addEventListener("click", ()=>{
    const v = $("#examDate").value || null;
    state.settings.examDate = v;
    saveState();
    setCountdownUI();
    renderDashboard(); renderAI();
    toast("Kaydedildi.");
  });
  $("#btnSaveGoals").addEventListener("click", ()=>{
    state.settings.goals = {
      totalQuestions: Number($("#goalTotalQ").value||30000),
      minDailyQuestions: Number($("#goalMinQ").value||120)
    };
    saveState();
    renderDashboard(); renderAI();
    toast("Hedefler kaydedildi.");
  });

  $("#btnExport").addEventListener("click", exportJSON);
  $("#importFile").addEventListener("change", (e)=>{
    const f = e.target.files?.[0];
    if (f) importJSON(f);
    e.target.value="";
  });
  $("#importTopicsFile").addEventListener("change", (e)=>{
    const f = e.target.files?.[0];
    if (f) importTopicsJSON(f);
    e.target.value="";
  });

  $("#btnWipe").addEventListener("click", wipeAll);
  $("#btnBackup").addEventListener("click", ()=>setView("settings"));

  // modal
  $("#modalClose").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e)=>{ if (e.target.id==="modal") closeModal(); });

  // quick actions
  $("#btnQuickAdd").addEventListener("click", ()=>{
    setView("practice");
    $("#pDate").value = todayISO();
    $("#pTotal").focus();
  });
  $("#btnQuickNote").addEventListener("click", ()=>{
    setView("notes");
    $("#nDate").value = todayISO();
    $("#nText").focus();
  });

  // readme in modal
  $("#openReadme").addEventListener("click", async (e)=>{
    e.preventDefault();
    const res = await fetch("README.md", {cache:"no-store"});
    const text = await res.text();
    openModal("Kurulum / GitHub Pages", `<pre style="white-space:pre-wrap; font-size:12px; color:var(--text)">${escapeHtml(text)}</pre>`, [
      {text:"Kapat", className:"btn primary", onClick:closeModal}
    ]);
  });

  // keyboard shortcuts
  let g=false, gTime=0;
  document.addEventListener("keydown", (e)=>{
    if (e.key==="/"){
      const s = $("#topicSearch");
      if (ui.activeView!=="topics") setView("topics");
      setTimeout(()=>s.focus(), 0);
      e.preventDefault();
      return;
    }
    if (e.key.toLowerCase()==="g"){
      g=true; gTime=Date.now();
      return;
    }
    if (g && (Date.now()-gTime)<900){
      if (e.key.toLowerCase()==="d") setView("dashboard");
      if (e.key.toLowerCase()==="k") setView("topics");
      if (e.key.toLowerCase()==="s") setView("practice");
      g=false;
    } else {
      g=false;
    }
  });
}

function bootUI(){
  applyTheme();
  setCountdownUI();
  renderDashboard();
  renderTopics();
  renderPractice();
  renderNotes();
  renderAI();
  renderSettings();
}

(async function init(){
  state = await loadState();
  ensureTopicIds();
  if (!state.settings.examDate){
    // default: 137 days from today (user context), can be edited
    const d = new Date(); d.setDate(d.getDate()+137);
    state.settings.examDate = d.toISOString().slice(0,10);
  }
  saveState();
  applyTheme();
  wireEvents();
  bootUI();
})();
