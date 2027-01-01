const STORAGE_KEY = 'mta2029_v4_state';
const LEGACY_STORAGE_KEYS = ['mta2029_v3_state'];
const DAY_MS = 86400000;

const DEFAULT_STATE = {
  gradeFilter: '10',
  subjectFilter: 'ALL',
  noteFilter: 'ALL',
  apiKey: '',
  aiModel: 'auto',
  supabase: {
    url: 'https://iuezvuzvnhscxkqdrccp.supabase.co',
    key: 'sb_publishable_o8O08I4ZFykn4f7It54BmA_tr_8lhDq',
    userKey: 'ducminh-mta-2029'
  },
  profile: 'Học sinh lớp 10 (THPT Nam Trực), hướng khối tự nhiên & AI, mục tiêu Học viện Kỹ thuật Quân sự (MTA) 2029. Giải thích rõ bản chất, công thức, ví dụ và bẫy đề hay gặp.',
  weeklyNote: '',
  monthlyNote: '',
  pomoMinutes: 0,
  studyLogs: [],
  quizScores: [],
  chats: {},
  roadmap: [
    { id: 1, grade: '10', subject: 'Toán', title: 'Mệnh đề & Tập hợp', done: false },
    { id: 2, grade: '10', subject: 'Vật lí', title: 'Động học cơ bản', done: false },
    { id: 3, grade: '10', subject: 'Tiếng Anh', title: 'Các thì nền tảng', done: false }
  ],
  notes: [
    { id: 1, subject: 'Toán', trap: 'Điều kiện', front: 'Điều kiện √A', back: 'A ≥ 0 (nhớ kiểm tra mẫu ≠ 0)', ease: 2.5, interval: 1, reps: 0, dueAt: Date.now() }
  ]
};

const TAB_META = {
  dashboard: ['Tổng quan & Đánh giá', 'Theo dõi tiến độ mục tiêu Học viện Kỹ thuật Quân sự 2029'],
  ai: ['Trợ lý AI Học tập', 'KaTeX · Dán ảnh đề bài · Nhớ ngữ cảnh & lỗi sai Sổ tay'],
  roadmap: ['Lộ trình 3 năm', 'Đánh dấu hoàn thành bài học và luyện Mini-Quiz ngay'],
  notes: ['Sổ tay & SM-2', 'Spaced Repetition tính lịch ôn tự động theo mức độ nhớ'],
  reports: ['Thống kê tuần & Báo cáo tháng', 'Tự nhận diện môn cần cải thiện & phân bổ lại giờ học'],
  settings: ['SQL & Hồ sơ', 'Cấu hình đồng bộ Supabase và Gemini API Key']
};

function loadInitialState() {
  let current = null;
  try { current = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch {}
  let legacy = null;
  for (const k of LEGACY_STORAGE_KEYS) {
    const raw = localStorage.getItem(k);
    if (raw) {
      try { legacy = JSON.parse(raw); break; } catch {}
    }
  }
  const merged = {
    ...structuredClone(DEFAULT_STATE),
    ...(legacy || {}),
    ...(current || {})
  };
  if (!merged.apiKey && legacy?.apiKey) merged.apiKey = legacy.apiKey;
  return merged;
}

let state = loadInitialState();
state.supabase = { ...DEFAULT_STATE.supabase, ...(state.supabase || {}) };
state.studyLogs = Array.isArray(state.studyLogs) ? state.studyLogs : [];
state.chats = (state.chats && typeof state.chats === 'object') ? state.chats : {};
state.notes = (Array.isArray(state.notes) ? state.notes : []).map(n => ({
  trap: 'Điều kiện',
  ease: 2.5,
  interval: 1,
  reps: 0,
  dueAt: Date.now(),
  ...n
}));

let pendingImage = null;
let isSendingChat = false;
let pomoSeconds = 25 * 60;
let pomoPreset = 25;
let pomoTimer = null;

function todayKey(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

function saveLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    const slim = { ...state, chats: {} };
    for (const [k, list] of Object.entries(state.chats || {})) {
      slim.chats[k] = (list || []).map(({ image, ...rest }) => rest);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
  }
}

function hasSupabase() {
  return Boolean(state.supabase?.url && state.supabase?.key && state.supabase?.userKey);
}

function sbHeaders() {
  const key = state.supabase.key.trim();
  const headers = {
    apikey: key,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates'
  };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function restBase() {
  const clean = state.supabase.url.trim().replace(/\/+$/, '');
  return clean.endsWith('/rest/v1') ? clean : `${clean}/rest/v1`;
}

function setStatus(text) {
  const el = document.getElementById('sync-status');
  if (el) el.textContent = text;
}

function updateAIBadge() {
  const badge = document.getElementById('ai-badge');
  if (!badge) return;
  if (state.apiKey?.trim()) {
    badge.textContent = 'AI: Gemini đã gắn';
    badge.className = 'badge badge-ok';
  } else {
    badge.textContent = 'AI: Chế độ mô phỏng';
    badge.className = 'badge badge-warn';
  }
}

function recordStudyMinutes(subject, minutes) {
  if (!minutes || minutes <= 0) return;
  const date = todayKey(0);
  const existing = state.studyLogs.find(x => x.date === date && x.subject === subject);
  if (existing) existing.minutes += minutes;
  else state.studyLogs.push({ date, subject, minutes });
  state.pomoMinutes = (state.pomoMinutes || 0) + minutes;
}

async function syncToSQL() {
  saveLocal();
  if (!hasSupabase()) {
    setStatus('Local only (thiếu URL SQL)');
    return;
  }
  const { userKey } = state.supabase;
  const base = restBase();
  try {
    await fetch(`${base}/study_profiles?on_conflict=user_key`, {
      method: 'POST',
      headers: sbHeaders(),
      body: JSON.stringify([{
        user_key: userKey,
        profile_text: state.profile,
        weekly_note: state.weeklyNote,
        monthly_note: state.monthlyNote,
        pomo_minutes: state.pomoMinutes,
        quiz_scores: state.quizScores,
        updated_at: new Date().toISOString()
      }])
    });

    await fetch(`${base}/roadmap_lessons?user_key=eq.${encodeURIComponent(userKey)}`, { method: 'DELETE', headers: sbHeaders() });
    if (state.roadmap.length) {
      await fetch(`${base}/roadmap_lessons`, {
        method: 'POST',
        headers: sbHeaders(),
        body: JSON.stringify(state.roadmap.map(r => ({
          id: r.id, grade: r.grade, subject: r.subject, title: r.title, done: r.done, user_key: userKey
        })))
      });
    }

    await fetch(`${base}/study_notes?user_key=eq.${encodeURIComponent(userKey)}`, { method: 'DELETE', headers: sbHeaders() });
    if (state.notes.length) {
      await fetch(`${base}/study_notes`, {
        method: 'POST',
        headers: sbHeaders(),
        body: JSON.stringify(state.notes.map(n => ({
          id: n.id, subject: n.subject, front: n.front, back: n.back, user_key: userKey
        })))
      });
    }

    try {
      if (state.studyLogs.length) {
        const rows = state.studyLogs.slice(-120).map(l => ({
          user_key: userKey,
          log_date: l.date,
          subject: l.subject,
          minutes: l.minutes
        }));
        await fetch(`${base}/study_logs?on_conflict=user_key,log_date,subject`, {
          method: 'POST',
          headers: sbHeaders(),
          body: JSON.stringify(rows)
        });
      }
    } catch {}

    setStatus('Đã đồng bộ SQL ✓');
  } catch {
    setStatus('Lỗi SQL (đã lưu Local)');
  }
}

async function pullFromSQL() {
  if (!hasSupabase()) return;
  const { userKey } = state.supabase;
  const base = restBase();
  try {
    const q = `user_key=eq.${encodeURIComponent(userKey)}`;
    const [pRes, rRes, nRes, lRes] = await Promise.all([
      fetch(`${base}/study_profiles?${q}`, { headers: sbHeaders() }),
      fetch(`${base}/roadmap_lessons?${q}`, { headers: sbHeaders() }),
      fetch(`${base}/study_notes?${q}`, { headers: sbHeaders() }),
      fetch(`${base}/study_logs?${q}`, { headers: sbHeaders() }).catch(() => null)
    ]);
    const [profiles, roadmap, notes] = await Promise.all([pRes.json(), rRes.json(), nRes.json()]);
    if (Array.isArray(profiles) && profiles[0]) {
      state.profile = profiles[0].profile_text ?? state.profile;
      state.weeklyNote = profiles[0].weekly_note ?? '';
      state.monthlyNote = profiles[0].monthly_note ?? '';
      state.pomoMinutes = Math.max(state.pomoMinutes || 0, profiles[0].pomo_minutes ?? 0);
      state.quizScores = profiles[0].quiz_scores ?? [];
    }
    if (Array.isArray(roadmap) && roadmap.length) state.roadmap = roadmap;
    if (Array.isArray(notes) && notes.length) {
      const localMap = new Map(state.notes.map(x => [x.id, x]));
      state.notes = notes.map(n => ({ ...(localMap.get(n.id) || { ease: 2.5, interval: 1, reps: 0, dueAt: Date.now() }), ...n }));
    }
    if (lRes && lRes.ok) {
      const remoteLogs = await lRes.json();
      if (Array.isArray(remoteLogs) && remoteLogs.length) {
        const map = new Map();
        [...state.studyLogs, ...remoteLogs.map(x => ({ date: x.log_date, subject: x.subject, minutes: x.minutes }))]
          .forEach(item => {
            if (!item.date || !item.subject) return;
            map.set(`${item.date}|${item.subject}`, item);
          });
        state.studyLogs = [...map.values()];
      }
    }
    saveLocal();
    hydrateInputs();
    renderAll();
    setStatus('Đã kéo dữ liệu SQL ✓');
  } catch {
    setStatus('Không kéo được SQL');
  }
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatInlineMd(str) {
  return str
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
}

function renderMathText(raw) {
  const safe = escapeHtml(raw);
  const lines = safe.split('\n');
  let html = '';
  let inList = false;

  for (const lineRaw of lines) {
    const line = lineRaw.trim();
    if (/^[\*\-]\s+/.test(line)) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${formatInlineMd(line.replace(/^[\*\-]\s+/, ''))}</li>`;
    } else {
      if (inList) { html += '</ul>'; inList = false; }
      if (line) html += `<p>${formatInlineMd(line)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html;
}

function applyKatex(container) {
  if (!window.katex) return;
  container.querySelectorAll('.msg.ai').forEach(msg => {
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const txt = node.nodeValue;
        if (!txt || !txt.includes('$')) return;
        const frag = document.createDocumentFragment();
        const parts = txt.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
        for (const p of parts) {
          if (p.startsWith('$$') && p.endsWith('$$')) {
            const span = document.createElement('div');
            try { window.katex.render(p.slice(2, -2), span, { displayMode: true, throwOnError: false }); } catch { span.textContent = p; }
            frag.appendChild(span);
          } else if (p.startsWith('$') && p.endsWith('$')) {
            const span = document.createElement('span');
            try { window.katex.render(p.slice(1, -1), span, { displayMode: false, throwOnError: false }); } catch { span.textContent = p; }
            frag.appendChild(span);
          } else if (p) {
            frag.appendChild(document.createTextNode(p));
          }
        }
        node.replaceWith(frag);
      } else if (node.nodeType === Node.ELEMENT_NODE && !['CODE', 'PRE', 'BUTTON'].includes(node.tagName)) {
        [...node.childNodes].forEach(walk);
      }
    };
    walk(msg);
  });
}

function getLast7DaysMinutes() {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const date = todayKey(-i);
    const label = date.slice(5);
    const mins = state.studyLogs.filter(x => x.date === date).reduce((s, x) => s + x.minutes, 0);
    days.push({ date, label, mins });
  }
  return days;
}

function buildMonthlyReport() {
  const monthPrefix = todayKey(0).slice(0, 7);
  const monthLogs = state.studyLogs.filter(x => x.date.startsWith(monthPrefix));
  const totalMins = monthLogs.reduce((s, x) => s + x.minutes, 0);
  const subjects = ['Toán', 'Vật lí', 'Hóa học', 'Tiếng Anh', 'Tin / AI'];
  const bySub = Object.fromEntries(subjects.map(s => [s, 0]));
  monthLogs.forEach(x => { bySub[x.subject] = (bySub[x.subject] || 0) + x.minutes; });

  const notesBySub = Object.fromEntries(subjects.map(s => [s, state.notes.filter(n => n.subject === s).length]));
  const scores = subjects.map(s => ({
    subject: s,
    mins: bySub[s],
    notes: notesBySub[s],
    needScore: (notesBySub[s] * 25) - (bySub[s] / 30)
  })).sort((a, b) => b.needScore - a.needScore);

  const totalNeed = scores.reduce((sum, x) => sum + Math.max(10, x.needScore + 20), 0);
  const recs = scores.map(x => ({
    subject: x.subject,
    pct: Math.round((Math.max(10, x.needScore + 20) / totalNeed) * 100)
  }));

  return { monthPrefix, totalMins, bySub, weakest: scores[0], recs };
}

function renderReports() {
  const days = getLast7DaysMinutes();
  const weekTotal = days.reduce((s, d) => s + d.mins, 0);
  const maxMins = Math.max(60, ...days.map(d => d.mins));

  document.getElementById('week-total-badge').textContent = `${weekTotal} phút (${(weekTotal / 60).toFixed(1)}h)`;
  document.getElementById('weekly-chart').innerHTML = days.map(d => `
    <div class="bar-col">
      <span class="muted small">${d.mins}m</span>
      <div class="bar-fill" style="height:${Math.max(6, Math.round((d.mins / maxMins) * 110))}px"></div>
      <span class="small">${d.label}</span>
    </div>`).join('');

  const report = buildMonthlyReport();
  document.getElementById('subject-breakdown').innerHTML = Object.entries(report.bySub).map(([sub, mins]) => `
    <div class="breakdown-row">
      <span><strong>${sub}</strong></span>
      <span class="muted">${mins} phút (${(mins / 60).toFixed(1)}h)</span>
    </div>`).join('');

  document.getElementById('monthly-report-box').innerHTML = `
    <p><strong>Tháng ${report.monthPrefix}:</strong> Tổng <strong>${(report.totalMins / 60).toFixed(1)} giờ</strong> (${report.totalMins} phút).</p>
    <p><strong>Môn ưu tiên cải thiện:</strong> <span class="tag">${report.weakest.subject}</span> — đang có ${report.weakest.notes} thẻ lỗi/công thức và ${report.weakest.mins} phút trong tháng.</p>
    <p><strong>Đề xuất phân bổ lại thời gian tháng tới:</strong></p>
    <ul>${report.recs.map(r => `<li><strong>${r.subject}:</strong> ${r.pct}% tổng giờ học</li>`).join('')}</ul>
  `;
}

function renderDashboard() {
  const total = state.roadmap.length || 1;
  const done = state.roadmap.filter(r => r.done).length;
  document.getElementById('stat-done').textContent = `${done} / ${state.roadmap.length}`;
  document.getElementById('stat-progress').style.width = `${Math.round((done / total) * 100)}%`;

  const weekMins = getLast7DaysMinutes().reduce((s, d) => s + d.mins, 0);
  document.getElementById('stat-week-hours').textContent = `${(weekMins / 60).toFixed(1)}h`;
  document.getElementById('stat-week-delta').textContent = `${weekMins} / 840 phút mục tiêu tuần`;

  const dueCount = state.notes.filter(n => (n.dueAt || 0) <= Date.now()).length;
  document.getElementById('stat-due-cards').textContent = `${dueCount} thẻ tới hạn ôn`;
  document.getElementById('stat-notes').textContent = state.notes.length;

  const avg = state.quizScores.length
    ? Math.round(state.quizScores.reduce((a, b) => a + b, 0) / state.quizScores.length) + '%'
    : '--';
  document.getElementById('stat-score').textContent = avg;
}

function renderRoadmap() {
  const subFilter = document.getElementById('roadmap-subject-filter').value;
  const list = state.roadmap.filter(r => r.grade === state.gradeFilter && (subFilter === 'ALL' || r.subject === subFilter));
  const el = document.getElementById('roadmap-list');
  if (!list.length) {
    el.innerHTML = `<p class="muted">Chưa có bài học phù hợp cho lớp ${state.gradeFilter}.</p>`;
    return;
  }
  el.innerHTML = list.map(r => `
    <div class="lesson ${r.done ? 'done' : ''}">
      <div><span class="tag">${r.subject}</span> &nbsp; <strong>${r.title}</strong> ${r.done ? '✓' : ''}</div>
      <div class="btn-row">
        <button class="btn btn-sm ${r.done ? '' : 'btn-primary'}" onclick="toggleLesson(${r.id})">${r.done ? 'Bỏ xong' : 'Xong bài'}</button>
        <button class="btn btn-sm btn-amber" onclick="openQuiz(${r.id})">Quiz</button>
      </div>
    </div>`).join('');
}

window.toggleLesson = async (id) => {
  const item = state.roadmap.find(r => r.id === id);
  if (!item) return;
  item.done = !item.done;
  if (item.done) recordStudyMinutes(item.subject, 20);
  await syncToSQL();
  renderAll();
  if (item.done) openQuiz(id);
};

window.openQuiz = (id) => {
  const item = state.roadmap.find(r => r.id === id);
  if (!item) return;
  document.getElementById('quiz-title').textContent = `Mini-Quiz: ${item.title}`;
  document.getElementById('quiz-q').textContent = `Bước nào cần làm đầu tiên cho bài "${item.title}"?`;
  const opts = ['Xác định điều kiện & giả thiết', 'Đoán đáp án nhanh', 'Bỏ qua kiểm tra đơn vị'];
  document.getElementById('quiz-feedback').textContent = '';
  document.getElementById('quiz-opts').innerHTML = opts.map((o, i) =>
    `<button class="quiz-opt" onclick="finishQuiz(${i === 0}, '${item.subject}', '${item.title}')">${o}</button>`
  ).join('');
  document.getElementById('quiz-modal').classList.add('open');
};

window.finishQuiz = async (ok, subject, title) => {
  state.quizScores.push(ok ? 100 : 40);
  if (!ok) {
    state.notes.unshift({
      id: Date.now(), subject, trap: 'Điều kiện',
      front: `Lỗi: ${title}`, back: 'Cần rà lại điều kiện và bước biến đổi.',
      ease: 2.3, interval: 1, reps: 0, dueAt: Date.now()
    });
  }
  document.getElementById('quiz-feedback').textContent = ok ? 'Chuẩn! +100 điểm.' : 'Sai rồi — đã thêm vào Sổ tay SM-2.';
  await syncToSQL();
  renderDashboard();
  renderNotes();
  renderReports();
};

window.rateNoteSM2 = async (id, quality) => {
  const n = state.notes.find(x => x.id === id);
  if (!n) return;
  if (quality < 3) {
    n.reps = 0;
    n.interval = 1;
  } else {
    if (n.reps === 0) n.interval = 1;
    else if (n.reps === 1) n.interval = 3;
    else n.interval = Math.round(n.interval * n.ease);
    n.reps += 1;
  }
  n.ease = Math.max(1.3, +(n.ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))).toFixed(2));
  n.dueAt = Date.now() + n.interval * DAY_MS;
  await syncToSQL();
  renderNotes();
  renderDashboard();
};

function renderNotes() {
  const f = state.noteFilter;
  const now = Date.now();
  const list = state.notes.filter(n => {
    if (f === 'ALL') return true;
    if (f === 'DUE') return (n.dueAt || 0) <= now;
    return n.subject === f;
  });

  document.getElementById('flash-grid').innerHTML = list.map(n => {
    const dueDays = Math.ceil(((n.dueAt || now) - now) / DAY_MS);
    const dueLabel = dueDays <= 0 ? 'Cần ôn ngay' : `Ôn sau ${dueDays} ngày`;
    return `
      <div class="flashcard">
        <div>
          <div class="btn-row">
            <span class="tag">${n.subject}</span>
            <span class="muted small">${escapeHtml(n.trap || 'Điều kiện')} · ${dueLabel}</span>
          </div>
          <div style="margin-top:10px"><strong>${escapeHtml(n.front)}</strong></div>
          <div class="back mt-10">${escapeHtml(n.back)}</div>
        </div>
        <div class="sm2-row">
          <button class="btn btn-sm" onclick="rateNoteSM2(${n.id}, 1)">Quên</button>
          <button class="btn btn-sm" onclick="rateNoteSM2(${n.id}, 3)">Mơ hồ</button>
          <button class="btn btn-sm btn-primary" onclick="rateNoteSM2(${n.id}, 5)">Nhớ</button>
        </div>
      </div>`;
  }).join('') || '<p class="muted">Không có thẻ nào khớp bộ lọc.</p>';
}

function ensureMistakeQuizButton() {
  const clearBtn = document.getElementById('btn-clear-chat');
  if (!clearBtn || document.getElementById('btn-mistake-quiz')) return;
  const btn = document.createElement('button');
  btn.id = 'btn-mistake-quiz';
  btn.className = 'btn btn-sm btn-amber';
  btn.textContent = 'Đề từ lỗi sai';
  btn.addEventListener('click', () => {
    const sub = document.getElementById('ai-subject').value;
    const mistakes = state.notes.filter(n => n.subject === sub).slice(0, 5);
    const listText = mistakes.length
      ? mistakes.map(m => `- ${m.front} (${m.trap || 'Lưu ý'}): ${m.back}`).join('\n')
      : '- Chưa có thẻ lỗi riêng, hãy tạo 3 câu hỏi bẫy đề cơ bản.';
    document.getElementById('chat-input').value =
      `Tạo cho tôi 3 câu luyện tập ngắn đánh đúng các lỗi sai sau của môn ${sub}, kèm đáp án & bẫy đề:\n${listText}`;
    sendChat();
  });
  clearBtn.before(btn);
}

function renderChat() {
  ensureMistakeQuizButton();
  const sub = document.getElementById('ai-subject').value;
  const msgs = state.chats[sub] || [];
  const box = document.getElementById('chat-box');
  if (!msgs.length) {
    box.innerHTML = `<div class="msg ai"><p>Sẵn sàng hỗ trợ môn <strong>${sub}</strong>. Bạn có thể dán ảnh đề bài (<code>Ctrl+V</code>), hỏi trực tiếp hoặc bấm <strong>Đề từ lỗi sai</strong>.</p></div>`;
    return;
  }
  box.innerHTML = msgs.map((m, idx) => {
    const imgHtml = m.image ? `<img class="msg-img" src="${m.image}" alt="Ảnh đề bài" />` : '';
    if (m.role === 'user') {
      return `<div class="msg user">${imgHtml}${renderMathText(m.text)}</div>`;
    }
    const isPendingOrError = m.text.startsWith('⏳') || m.text.startsWith('⚠️');
    const actionsHtml = isPendingOrError ? '' : `
      <div class="msg-actions">
        <button class="btn btn-sm" onclick="copyChatMsg('${sub}', ${idx})">Copy</button>
        <button class="btn btn-sm" onclick="saveChatToNotes('${sub}', ${idx})">+ Lưu Sổ tay</button>
      </div>`;
    return `
      <div class="msg ai">
        ${imgHtml}
        ${renderMathText(m.text)}
        ${actionsHtml}
      </div>`;
  }).join('');
  applyKatex(box);
  box.scrollTop = box.scrollHeight;
}

window.copyChatMsg = (sub, idx) => {
  const m = state.chats[sub]?.[idx];
  if (!m) return;
  navigator.clipboard?.writeText(m.text);
  setStatus('Đã copy câu trả lời ✓');
};

window.saveChatToNotes = async (sub, idx) => {
  const m = state.chats[sub]?.[idx];
  if (!m) return;
  state.notes.unshift({
    id: Date.now(),
    subject: sub,
    trap: 'Điều kiện',
    front: `Tóm tắt ${sub}`,
    back: m.text.slice(0, 220),
    ease: 2.5,
    interval: 1,
    reps: 0,
    dueAt: Date.now()
  });
  await syncToSQL();
  renderNotes();
  renderDashboard();
  setStatus('Đã nạp vào Sổ tay SM-2 ✓');
};

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

async function sendChat() {
  if (isSendingChat) return;
  const input = document.getElementById('chat-input');
  const sendBtn = document.getElementById('btn-send-chat');
  const text = input.value.trim();
  if (!text && !pendingImage) return;

  isSendingChat = true;
  sendBtn.disabled = true;

  const sub = document.getElementById('ai-subject').value;
  const mode = document.getElementById('ai-mode').value;
  const selectedModel = document.getElementById('ai-model').value;

  state.chats[sub] = state.chats[sub] || [];
  const imgSnapshot = pendingImage ? pendingImage.dataUrl : null;
  state.chats[sub].push({ role: 'user', text: text || '(Xem ảnh đề bài)', image: imgSnapshot });
  state.chats[sub].push({ role: 'ai', text: '⏳ Đang xử lý phản hồi...' });
  const pendingIdx = state.chats[sub].length - 1;

  input.value = '';
  clearPendingImage();
  renderChat();

  const apiKey = (state.apiKey || document.getElementById('api-key')?.value || '').trim();
  let reply = '⚠️ Chưa có Gemini API Key. Mở tab **SQL & Hồ sơ**, dán key rồi bấm **Lưu hồ sơ & Key**.';

  if (apiKey) {
    state.apiKey = apiKey;
    updateAIBadge();
    const recentNotes = state.notes.filter(n => n.subject === sub).slice(0, 3).map(n => `- ${n.front}: ${n.back}`).join('\n');
    const historyText = state.chats[sub].slice(-7, -1).map(m => `${m.role === 'user' ? 'Học sinh' : 'AI'}: ${m.text}`).join('\n');
    const prompt = `${state.profile}\nMôn: ${sub} | Chế độ: ${mode}\n${recentNotes ? `Lỗi sai / lưu ý gần đây:\n${recentNotes}\n` : ''}Lịch sử gần đây:\n${historyText}\n\nTrả lời súc tích, dùng LaTeX ($...$ hoặc $$...$$) cho công thức.`;

    const parts = [{ text: prompt }];
    if (imgSnapshot) {
      const match = imgSnapshot.match(/^data:(.*?);base64,(.*)$/);
      if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
    }

    const models = selectedModel === 'auto'
      ? ['gemini-3.8-flash', 'gemini-3-flash', 'gemini-2.5-flash']
      : [selectedModel];

    let lastError = '';
    for (const model of models) {
      try {
        const res = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts }] })
          },
          15000
        );
        if (res.status === 429) { reply = '⚠️ Chạm giới hạn lượt gọi (429). Thử lại sau 30–60s.'; lastError = ''; break; }
        const data = await res.json().catch(() => ({}));
        const textOut = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (res.ok && textOut) { reply = textOut; lastError = ''; break; }
        const msg = data?.error?.message || `HTTP ${res.status}`;
        lastError = `⚠️ Lỗi API (${model}): ${msg}`;
        if (!/no longer available|not found|not supported|high demand|overloaded|unavailable/i.test(msg) && ![500, 502, 503, 504].includes(res.status)) break;
      } catch (err) {
        lastError = err?.name === 'AbortError'
          ? `⚠️ Model ${model} phản hồi quá 15s, đang thử bản dự phòng...`
          : `⚠️ Lỗi kết nối mạng hoặc CORS: ${err?.message || 'Không gọi được API'}`;
      }
    }
    if (lastError) reply = lastError;
  }

  state.chats[sub][pendingIdx] = { role: 'ai', text: reply };
  saveLocal();
  renderChat();
  isSendingChat = false;
  sendBtn.disabled = false;
}

function setPendingImage(file) {
  const reader = new FileReader();
  reader.onload = () => {
    pendingImage = { dataUrl: reader.result };
    document.getElementById('img-preview').src = reader.result;
    document.getElementById('img-preview-bar').classList.remove('hidden');
  };
  reader.readAsDataURL(file);
}

function clearPendingImage() {
  pendingImage = null;
  document.getElementById('ai-image-input').value = '';
  document.getElementById('img-preview-bar').classList.add('hidden');
}

function switchTab(tab) {
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tab));
  const [title, desc] = TAB_META[tab] || ['MTA-2029', ''];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-desc').textContent = desc;
  if (tab === 'reports') renderReports();
}

function hydrateInputs() {
  document.getElementById('weekly-note').value = state.weeklyNote || '';
  document.getElementById('monthly-note').value = state.monthlyNote || '';
  document.getElementById('profile-text').value = state.profile || '';
  document.getElementById('api-key').value = state.apiKey || '';
  document.getElementById('ai-model').value = state.aiModel || 'auto';
  document.getElementById('sb-url').value = state.supabase?.url || DEFAULT_STATE.supabase.url;
  document.getElementById('sb-key').value = state.supabase?.key || DEFAULT_STATE.supabase.key;
  document.getElementById('sb-user-key').value = state.supabase?.userKey || 'ducminh-mta-2029';
}

function renderAll() {
  updateAIBadge();
  renderDashboard();
  renderRoadmap();
  renderNotes();
  renderChat();
  renderReports();
}

function updatePomoClock() {
  const m = String(Math.floor(pomoSeconds / 60)).padStart(2, '0');
  const s = String(pomoSeconds % 60).padStart(2, '0');
  document.getElementById('pomo-clock').textContent = `${m}:${s}`;
}

document.querySelectorAll('#pomo-presets .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#pomo-presets .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    pomoPreset = Number(btn.dataset.mins);
    pomoSeconds = pomoPreset * 60;
    clearInterval(pomoTimer); pomoTimer = null;
    document.getElementById('btn-pomo-toggle').textContent = 'Bắt đầu';
    updatePomoClock();
  });
});

document.getElementById('btn-pomo-toggle').addEventListener('click', async () => {
  const btn = document.getElementById('btn-pomo-toggle');
  if (pomoTimer) {
    clearInterval(pomoTimer); pomoTimer = null;
    btn.textContent = 'Tiếp tục';
    return;
  }
  btn.textContent = 'Tạm dừng';
  pomoTimer = setInterval(async () => {
    pomoSeconds -= 1;
    if (pomoSeconds <= 0) {
      clearInterval(pomoTimer); pomoTimer = null;
      const sub = document.getElementById('pomo-subject').value;
      recordStudyMinutes(sub, pomoPreset);
      pomoSeconds = pomoPreset * 60;
      btn.textContent = 'Bắt đầu';
      await syncToSQL();
      renderDashboard(); renderReports();
      alert(`Hoàn thành ${pomoPreset} phút môn ${sub}!`);
    }
    updatePomoClock();
  }, 1000);
});

document.getElementById('btn-pomo-reset').addEventListener('click', () => {
  clearInterval(pomoTimer); pomoTimer = null;
  pomoSeconds = pomoPreset * 60;
  document.getElementById('btn-pomo-toggle').textContent = 'Bắt đầu';
  updatePomoClock();
});

document.getElementById('btn-pomo-log').addEventListener('click', async () => {
  const sub = document.getElementById('pomo-subject').value;
  recordStudyMinutes(sub, 15);
  await syncToSQL();
  renderDashboard(); renderReports();
});

document.querySelectorAll('.nav-btn').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

document.querySelectorAll('#ai-subject-pills .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#ai-subject-pills .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('ai-subject').value = btn.dataset.val;
    renderChat();
  });
});

document.querySelectorAll('#grade-pills .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#grade-pills .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.gradeFilter = btn.dataset.grade;
    renderRoadmap();
  });
});

document.querySelectorAll('#note-filter-pills .seg-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#note-filter-pills .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.noteFilter = btn.dataset.filter;
    renderNotes();
  });
});

document.getElementById('roadmap-subject-filter').addEventListener('change', renderRoadmap);
document.getElementById('ai-model').addEventListener('change', e => { state.aiModel = e.target.value; saveLocal(); });
document.getElementById('btn-send-chat').addEventListener('click', sendChat);
document.getElementById('chat-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });
document.getElementById('chat-input').addEventListener('paste', e => {
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (item) setPendingImage(item.getAsFile());
});
document.getElementById('ai-image-input').addEventListener('change', e => {
  if (e.target.files?.[0]) setPendingImage(e.target.files[0]);
});
document.getElementById('btn-remove-img').addEventListener('click', clearPendingImage);
document.getElementById('btn-clear-chat').addEventListener('click', () => {
  const sub = document.getElementById('ai-subject').value;
  state.chats[sub] = []; saveLocal(); renderChat();
});

document.getElementById('qa-go-ai').addEventListener('click', () => switchTab('ai'));
document.getElementById('qa-go-sm2').addEventListener('click', () => {
  state.noteFilter = 'DUE';
  document.querySelectorAll('#note-filter-pills .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.filter === 'DUE'));
  switchTab('notes'); renderNotes();
});
document.getElementById('qa-go-report').addEventListener('click', () => switchTab('reports'));
document.getElementById('qa-export-json').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `mta2029-backup-${todayKey(0)}.json`;
  a.click();
});

document.getElementById('btn-download-report').addEventListener('click', () => {
  const r = buildMonthlyReport();
  const text = [
    `BÁO CÁO HỌC TẬP THÁNG ${r.monthPrefix} - MTA-2029`,
    `Tổng thời gian: ${r.totalMins} phút (${(r.totalMins / 60).toFixed(1)}h)`,
    ...Object.entries(r.bySub).map(([k, v]) => `- ${k}: ${v} phút`),
    `Môn ưu tiên cải thiện: ${r.weakest.subject}`,
    `Đề xuất tháng tới: ` + r.recs.map(x => `${x.subject} ${x.pct}%`).join(', ')
  ].join('\n');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bao-cao-thang-${r.monthPrefix}.txt`;
  a.click();
});

const PALETTE_ITEMS = [
  { label: '📊 Tổng quan', run: () => switchTab('dashboard') },
  { label: '🤖 Trợ lý AI', run: () => switchTab('ai') },
  { label: '🗺️ Lộ trình 3 năm', run: () => switchTab('roadmap') },
  { label: '🃏 Sổ tay & SM-2', run: () => switchTab('notes') },
  { label: '📈 Thống kê & Báo cáo tháng', run: () => switchTab('reports') },
  { label: '⚙️ SQL & Hồ sơ', run: () => switchTab('settings') },
  { label: '🗑️ Xóa hội thoại môn hiện tại', run: () => {
    const sub = document.getElementById('ai-subject').value;
    state.chats[sub] = []; saveLocal(); renderChat();
  } }
];

function openPalette() {
  const modal = document.getElementById('palette-modal');
  const input = document.getElementById('palette-input');
  modal.classList.add('open');
  input.value = '';
  renderPalette('');
  input.focus();
}

function renderPalette(q) {
  const items = PALETTE_ITEMS.filter(x => x.label.toLowerCase().includes(q.toLowerCase()));
  document.getElementById('palette-results').innerHTML = items.map((x, i) =>
    `<button class="palette-item" data-idx="${i}">${x.label}</button>`
  ).join('');
  document.querySelectorAll('.palette-item').forEach(btn => {
    btn.addEventListener('click', () => {
      items[Number(btn.dataset.idx)].run();
      document.getElementById('palette-modal').classList.remove('open');
    });
  });
}

document.getElementById('btn-open-palette').addEventListener('click', openPalette);
document.getElementById('btn-close-palette').addEventListener('click', () => document.getElementById('palette-modal').classList.remove('open'));
document.getElementById('palette-input').addEventListener('input', e => renderPalette(e.target.value));
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if (e.key === 'Escape') {
    document.getElementById('palette-modal').classList.remove('open');
    document.getElementById('quiz-modal').classList.remove('open');
  }
});

document.getElementById('btn-close-quiz').addEventListener('click', () => document.getElementById('quiz-modal').classList.remove('open'));
document.getElementById('btn-sync-now').addEventListener('click', async () => { await syncToSQL(); await pullFromSQL(); });
document.getElementById('btn-save-eval').addEventListener('click', async () => { state.weeklyNote = document.getElementById('weekly-note').value; await syncToSQL(); });
document.getElementById('btn-save-month').addEventListener('click', async () => { state.monthlyNote = document.getElementById('monthly-note').value; await syncToSQL(); });

document.getElementById('btn-add-lesson').addEventListener('click', async () => {
  const title = prompt('Tên bài học:'); if (!title) return;
  const subject = prompt('Môn:', 'Toán') || 'Toán';
  state.roadmap.push({ id: Date.now(), grade: state.gradeFilter, subject, title, done: false });
  await syncToSQL(); renderAll();
});

document.getElementById('btn-add-note').addEventListener('click', async () => {
  const subject = document.getElementById('note-subject').value;
  const trap = document.getElementById('note-trap').value;
  const front = document.getElementById('note-front').value.trim();
  const back = document.getElementById('note-back').value.trim();
  if (!front || !back) return;
  state.notes.unshift({ id: Date.now(), subject, trap, front, back, ease: 2.5, interval: 1, reps: 0, dueAt: Date.now() });
  document.getElementById('note-front').value = '';
  document.getElementById('note-back').value = '';
  await syncToSQL(); renderAll();
});

document.getElementById('btn-toggle-key').addEventListener('click', () => {
  const inp = document.getElementById('api-key');
  inp.type = inp.type === 'password' ? 'text' : 'password';
});

document.getElementById('btn-ping-api').addEventListener('click', async () => {
  const key = (document.getElementById('api-key').value || state.apiKey || '').trim();
  if (!key) return alert('Chưa có API Key.');
  try {
    const res = await fetchWithTimeout(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`, {}, 10000);
    alert(res.ok ? 'API Key hợp lệ (200 OK).' : `Lỗi API: HTTP ${res.status}`);
  } catch { alert('Không kết nối được tới Gemini API.'); }
});

document.getElementById('btn-save-profile').addEventListener('click', async () => {
  state.profile = document.getElementById('profile-text').value;
  state.apiKey = document.getElementById('api-key').value.trim();
  updateAIBadge(); await syncToSQL();
  alert('Đã lưu hồ sơ & API Key.');
});

document.getElementById('btn-save-sql').addEventListener('click', async () => {
  state.supabase = {
    url: document.getElementById('sb-url').value.trim() || DEFAULT_STATE.supabase.url,
    key: document.getElementById('sb-key').value.trim() || DEFAULT_STATE.supabase.key,
    userKey: document.getElementById('sb-user-key').value.trim() || 'ducminh-mta-2029'
  };
  saveLocal(); await pullFromSQL(); await syncToSQL();
});

document.getElementById('import-json-input').addEventListener('change', e => {
  const file = e.target.files?.[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const parsed = JSON.parse(reader.result);
      state = { ...state, ...parsed, apiKey: state.apiKey };
      hydrateInputs(); await syncToSQL(); renderAll();
      alert('Đã nhập dữ liệu JSON.');
    } catch { alert('File JSON không hợp lệ.'); }
  };
  reader.readAsText(file);
});

updatePomoClock();
hydrateInputs();
renderAll();
pullFromSQL();
