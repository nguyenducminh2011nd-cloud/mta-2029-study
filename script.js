const STORAGE_KEY = 'mta2029_v2_state';
const DEFAULT_STATE = {
  gradeFilter: '10',
  apiKey: '',
  supabase: {
    url: 'https://iuezvuzvnhscxkqdrccp.supabase.co',
    key: 'sb_publishable_o8O08I4ZFykn4f7It54BmA_tr_8lhDq',
    userKey: 'ducminh-mta-2029'
  },
  profile: 'Học sinh lớp 10 (THPT Nam Trực), hướng khối tự nhiên & AI, mục tiêu MTA 2029. Giải rõ bản chất, công thức, ví dụ và bẫy hay gặp.',
  weeklyNote: '',
  monthlyNote: '',
  pomoMinutes: 0,
  quizScores: [],
  chats: {},
  roadmap: [
    { id: 1, grade: '10', subject: 'Toán', title: 'Mệnh đề & Tập hợp', done: false },
    { id: 2, grade: '10', subject: 'Vật lí', title: 'Động học cơ bản', done: false },
    { id: 3, grade: '10', subject: 'Tiếng Anh', title: 'Các thì nền tảng', done: false }
  ],
  notes: [
    { id: 1, subject: 'Toán', front: 'Điều kiện √A', back: 'A ≥ 0 (nhớ kiểm tra mẫu ≠ 0)' }
  ]
};

let state = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') || structuredClone(DEFAULT_STATE);
state.supabase = { ...DEFAULT_STATE.supabase, ...(state.supabase || {}) };
if (!state.supabase.url) state.supabase.url = DEFAULT_STATE.supabase.url;
if (!state.supabase.key) state.supabase.key = DEFAULT_STATE.supabase.key;

function saveLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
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
  if (key.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

function restBase() {
  const clean = state.supabase.url.trim().replace(/\/+$/, '');
  return clean.endsWith('/rest/v1') ? clean : `${clean}/rest/v1`;
}

async function syncToSQL() {
  saveLocal();
  if (!hasSupabase()) {
    setStatus('Chế độ: Local only (thiếu Project URL)');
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

    await fetch(`${base}/roadmap_lessons?user_key=eq.${encodeURIComponent(userKey)}`, {
      method: 'DELETE',
      headers: sbHeaders()
    });
    if (state.roadmap.length) {
      await fetch(`${base}/roadmap_lessons`, {
        method: 'POST',
        headers: sbHeaders(),
        body: JSON.stringify(state.roadmap.map(r => ({ ...r, user_key: userKey })))
      });
    }

    await fetch(`${base}/study_notes?user_key=eq.${encodeURIComponent(userKey)}`, {
      method: 'DELETE',
      headers: sbHeaders()
    });
    if (state.notes.length) {
      await fetch(`${base}/study_notes`, {
        method: 'POST',
        headers: sbHeaders(),
        body: JSON.stringify(state.notes.map(n => ({ ...n, user_key: userKey })))
      });
    }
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
    const [pRes, rRes, nRes] = await Promise.all([
      fetch(`${base}/study_profiles?${q}`, { headers: sbHeaders() }),
      fetch(`${base}/roadmap_lessons?${q}`, { headers: sbHeaders() }),
      fetch(`${base}/study_notes?${q}`, { headers: sbHeaders() })
    ]);
    const [profiles, roadmap, notes] = await Promise.all([pRes.json(), rRes.json(), nRes.json()]);
    if (Array.isArray(profiles) && profiles[0]) {
      state.profile = profiles[0].profile_text ?? state.profile;
      state.weeklyNote = profiles[0].weekly_note ?? '';
      state.monthlyNote = profiles[0].monthly_note ?? '';
      state.pomoMinutes = profiles[0].pomo_minutes ?? 0;
      state.quizScores = profiles[0].quiz_scores ?? [];
    }
    if (Array.isArray(roadmap) && roadmap.length) state.roadmap = roadmap;
    if (Array.isArray(notes) && notes.length) state.notes = notes;
    saveLocal();
    hydrateInputs();
    renderAll();
    setStatus('Đã kéo dữ liệu SQL ✓');
  } catch {
    setStatus('Không kéo được SQL');
  }
}

function setStatus(text) {
  document.getElementById('sync-status').textContent = text;
}

function renderDashboard() {
  const done = state.roadmap.filter(r => r.done).length;
  document.getElementById('stat-done').textContent = `${done} / ${state.roadmap.length}`;
  document.getElementById('stat-notes').textContent = state.notes.length;
  const avg = state.quizScores.length
    ? Math.round(state.quizScores.reduce((a, b) => a + b, 0) / state.quizScores.length) + '%'
    : '--';
  document.getElementById('stat-score').textContent = avg;
}

function renderRoadmap() {
  const list = state.roadmap.filter(r => r.grade === state.gradeFilter);
  document.getElementById('roadmap-list').innerHTML = list.map(r => `
    <div class="lesson">
      <div><strong>[${r.subject}]</strong> ${r.title} ${r.done ? '✓' : ''}</div>
      <div>
        <button class="btn btn-sm" onclick="toggleLesson(${r.id})">${r.done ? 'Bỏ xong' : 'Xong bài'}</button>
        <button class="btn btn-sm btn-amber" onclick="openQuiz(${r.id})">Quiz</button>
      </div>
    </div>`).join('');
}

window.toggleLesson = async (id) => {
  const item = state.roadmap.find(r => r.id === id);
  if (!item) return;
  item.done = !item.done;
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
  if (!ok) state.notes.unshift({ id: Date.now(), subject, front: `Lỗi: ${title}`, back: 'Cần rà lại điều kiện và bước biến đổi.' });
  document.getElementById('quiz-feedback').textContent = ok ? 'Chuẩn! +100 điểm.' : 'Sai rồi — đã thêm vào sổ tay.';
  await syncToSQL();
  renderDashboard();
  renderNotes();
};

function renderNotes() {
  document.getElementById('flash-grid').innerHTML = state.notes.map(n => `
    <div class="flashcard" onclick="this.classList.toggle('flipped')">
      <div><small>${n.subject}</small><div><strong>${n.front}</strong></div></div>
      <div class="back">${n.back}</div>
    </div>`).join('');
}

function renderChat() {
  const sub = document.getElementById('ai-subject').value;
  const msgs = state.chats[sub] || [];
  document.getElementById('chat-box').innerHTML = msgs.map(m =>
    `<div class="msg ${m.role}">${m.text}</div>`
  ).join('');
}

async function sendChat() {
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text) return;
  const sub = document.getElementById('ai-subject').value;
  const mode = document.getElementById('ai-mode').value;
  state.chats[sub] = state.chats[sub] || [];
  state.chats[sub].push({ role: 'user', text });
  input.value = '';
  renderChat();

  let reply = `[Mô phỏng · ${sub} · ${mode}] Đã nạp hồ sơ. Hãy kiểm tra điều kiện, công thức và bẫy đề.`;
  if (state.apiKey) {
    const prompt = `${state.profile}\nMôn: ${sub} | Chế độ: ${mode}\nCâu hỏi: ${text}`;
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(state.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
    });
    const data = await res.json();
    reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'Lỗi phản hồi API.';
  }
  state.chats[sub].push({ role: 'ai', text: reply });
  saveLocal();
  renderChat();
}

function hydrateInputs() {
  document.getElementById('weekly-note').value = state.weeklyNote || '';
  document.getElementById('monthly-note').value = state.monthlyNote || '';
  document.getElementById('profile-text').value = state.profile || '';
  document.getElementById('api-key').value = state.apiKey || '';
  document.getElementById('sb-url').value = state.supabase?.url || DEFAULT_STATE.supabase.url;
  document.getElementById('sb-key').value = state.supabase?.key || DEFAULT_STATE.supabase.key;
  document.getElementById('sb-user-key').value = state.supabase?.userKey || 'ducminh-mta-2029';
}

function renderAll() {
  renderDashboard();
  renderRoadmap();
  renderNotes();
  renderChat();
}

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  });
});

document.querySelectorAll('.grade-btn').forEach(btn => {
  btn.addEventListener('click', () => { state.gradeFilter = btn.dataset.grade; renderRoadmap(); });
});

document.getElementById('btn-send-chat').addEventListener('click', sendChat);
document.getElementById('ai-subject').addEventListener('change', renderChat);
document.getElementById('btn-close-quiz').addEventListener('click', () => document.getElementById('quiz-modal').classList.remove('open'));
document.getElementById('btn-sync-now').addEventListener('click', async () => { await syncToSQL(); await pullFromSQL(); });

document.getElementById('btn-save-eval').addEventListener('click', async () => {
  state.weeklyNote = document.getElementById('weekly-note').value;
  await syncToSQL();
});
document.getElementById('btn-save-month').addEventListener('click', async () => {
  state.monthlyNote = document.getElementById('monthly-note').value;
  await syncToSQL();
});
document.getElementById('btn-add-lesson').addEventListener('click', async () => {
  const title = prompt('Tên bài học:');
  if (!title) return;
  const subject = prompt('Môn:', 'Toán') || 'Toán';
  state.roadmap.push({ id: Date.now(), grade: state.gradeFilter, subject, title, done: false });
  await syncToSQL();
  renderAll();
});
document.getElementById('btn-add-note').addEventListener('click', async () => {
  const subject = document.getElementById('note-subject').value;
  const front = document.getElementById('note-front').value.trim();
  const back = document.getElementById('note-back').value.trim();
  if (!front || !back) return;
  state.notes.unshift({ id: Date.now(), subject, front, back });
  await syncToSQL();
  renderAll();
});
document.getElementById('btn-save-profile').addEventListener('click', async () => {
  state.profile = document.getElementById('profile-text').value;
  state.apiKey = document.getElementById('api-key').value.trim();
  await syncToSQL();
  alert('Đã lưu hồ sơ.');
});
document.getElementById('btn-save-sql').addEventListener('click', async () => {
  state.supabase = {
    url: document.getElementById('sb-url').value.trim() || DEFAULT_STATE.supabase.url,
    key: document.getElementById('sb-key').value.trim() || DEFAULT_STATE.supabase.key,
    userKey: document.getElementById('sb-user-key').value.trim() || 'ducminh-mta-2029'
  };
  saveLocal();
  await pullFromSQL();
  await syncToSQL();
});

hydrateInputs();
renderAll();
pullFromSQL();
