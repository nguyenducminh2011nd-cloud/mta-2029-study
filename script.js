const STORAGE_KEY = 'mta2029_v3_state';

const DEFAULT_STATE = {
  gradeFilter: '10',
  apiKey: '',
  supabase: {
    url: 'https://iuezvuzvnhscxkqdrccp.supabase.co',
    key: 'sb_publishable_o8O08I4ZFykn4f7It54BmA_tr_8lhDq',
    userKey: 'ducminh-mta-2029'
  },
  profile: 'Học sinh lớp 10 (THPT Nam Trực), hướng khối tự nhiên & AI, mục tiêu Học viện Kỹ thuật Quân sự (MTA) 2029. Giải thích rõ bản chất, công thức, ví dụ và bẫy đề hay gặp.',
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

const TAB_META = {
  dashboard: ['Tổng quan & Đánh giá', 'Theo dõi tiến độ mục tiêu Học viện Kỹ thuật Quân sự 2029'],
  ai: ['Trợ lý AI Học tập', 'Có nhớ ngữ cảnh hội thoại & tự nhắc lỗi sai từ Sổ tay'],
  roadmap: ['Lộ trình 3 năm', 'Đánh dấu hoàn thành bài học và luyện Mini-Quiz ngay'],
  notes: ['Sổ tay & Flashcard', 'Lưu công thức và lỗi sai thường gặp để ôn nhanh'],
  settings: ['SQL & Hồ sơ', 'Cấu hình đồng bộ Supabase và Gemini API Key']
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
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function restBase() {
  const clean = state.supabase.url.trim().replace(/\/+$/, '');
  return clean.endsWith('/rest/v1') ? clean : `${clean}/rest/v1`;
}

function setStatus(text) {
  document.getElementById('sync-status').textContent = text;
}

function updateAIBadge() {
  const badge = document.getElementById('ai-badge');
  if (state.apiKey?.trim()) {
    badge.textContent = 'AI: Gemini đã gắn';
    badge.className = 'badge badge-ok';
  } else {
    badge.textContent = 'AI: Chế độ mô phỏng';
    badge.className = 'badge badge-warn';
  }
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

function renderDashboard() {
  const total = state.roadmap.length || 1;
  const done = state.roadmap.filter(r => r.done).length;
  document.getElementById('stat-done').textContent = `${done} / ${state.roadmap.length}`;
  document.getElementById('stat-progress').style.width = `${Math.round((done / total) * 100)}%`;
  document.getElementById('stat-notes').textContent = state.notes.length;
  const avg = state.quizScores.length
    ? Math.round(state.quizScores.reduce((a, b) => a + b, 0) / state.quizScores.length) + '%'
    : '--';
  document.getElementById('stat-score').textContent = avg;
}

function renderRoadmap() {
  const list = state.roadmap.filter(r => r.grade === state.gradeFilter);
  const el = document.getElementById('roadmap-list');
  if (!list.length) {
    el.innerHTML = `<p class="muted">Chưa có bài học cho lớp ${state.gradeFilter}. Bấm "+ Thêm bài học" để bắt đầu.</p>`;
    return;
  }
  el.innerHTML = list.map(r => `
    <div class="lesson ${r.done ? 'done' : ''}">
      <div><span class="tag">${r.subject}</span> &nbsp; <strong>${r.title}</strong> ${r.done ? '✓' : ''}</div>
      <div class="lesson-actions">
        <button class="btn btn-sm ${r.done ? '' : 'btn-primary'}" onclick="toggleLesson(${r.id})">${r.done ? 'Bỏ xong' : 'Xong bài'}</button>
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
  document.getElementById('quiz-feedback').textContent = ok ? 'Chuẩn! +100 điểm.' : 'Sai rồi — đã thêm vào Sổ tay.';
  await syncToSQL();
  renderDashboard();
  renderNotes();
};

function renderNotes() {
  document.getElementById('flash-grid').innerHTML = state.notes.map(n => `
    <div class="flashcard" onclick="this.classList.toggle('flipped')">
      <div><span class="tag">${n.subject}</span><div style="margin-top:10px"><strong>${n.front}</strong></div></div>
      <div class="back">${n.back}</div>
    </div>`).join('');
}

function renderChat() {
  const sub = document.getElementById('ai-subject').value;
  const msgs = state.chats[sub] || [];
  const box = document.getElementById('chat-box');
  if (!msgs.length) {
    box.innerHTML = `<div class="msg ai">Sẵn sàng hỗ trợ môn <strong>${sub}</strong>. Bạn có thể gửi bài tập hoặc hỏi khái niệm — mình sẽ tự nhớ mạch chat và lỗi sai từ Sổ tay.</div>`;
    return;
  }
  box.innerHTML = msgs.map(m => `<div class="msg ${m.role}">${m.text}</div>`).join('');
  box.scrollTop = box.scrollHeight;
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

  const recentNotes = state.notes
    .filter(n => n.subject === sub)
    .slice(0, 3)
    .map(n => `- ${n.front}: ${n.back}`)
    .join('\n');

  const historyText = state.chats[sub]
    .slice(-6)
    .map(m => `${m.role === 'user' ? 'Học sinh' : 'AI'}: ${m.text}`)
    .join('\n');

  let reply = `[Mô phỏng · ${sub} · ${mode}] Đã nạp hồ sơ. Hãy kiểm tra điều kiện, công thức và bẫy đề.`;

  if (state.apiKey?.trim()) {
    const prompt = `${state.profile}\nMôn: ${sub} | Chế độ: ${mode}\n${recentNotes ? `Lỗi sai / lưu ý gần đây của học sinh:\n${recentNotes}\n` : ''}\nLịch sử gần đây:\n${historyText}\n\nHãy trả lời súc tích, dễ hiểu cho câu hỏi mới nhất.`;
    const models = ['gemini-3.8-flash', 'gemini-3-flash', 'gemini-2.5-flash'];
    let lastError = '';

    try {
      for (const model of models) {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(state.apiKey.trim())}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
          }
        );

        if (res.status === 429) {
          reply = '⚠️ Đã chạm giới hạn lượt gọi (429). Chờ khoảng 30–60 giây rồi gửi lại nhé.';
          lastError = '';
          break;
        }

        const data = await res.json();
        const textOut = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (res.ok && textOut) {
          reply = textOut;
          lastError = '';
          break;
        }

        const msg = data?.error?.message || `HTTP ${res.status}`;
        lastError = `Lỗi API (${model}): ${msg}`;
        if (
          !/no longer available|not found|not supported|high demand|overloaded|unavailable/i.test(msg) &&
          ![500, 502, 503, 504].includes(res.status)
        ) {
          break;
        }
      }
      if (lastError) reply = lastError;
    } catch {
      reply = '⚠️ Lỗi kết nối mạng hoặc API Key bị chặn. Đang chuyển về lưu local.';
    }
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
  updateAIBadge();
  renderDashboard();
  renderRoadmap();
  renderNotes();
  renderChat();
}

// Navigation
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + tab).classList.add('active');
    const [title, desc] = TAB_META[tab] || ['MTA-2029', ''];
    document.getElementById('page-title').textContent = title;
    document.getElementById('page-desc').textContent = desc;
  });
});

document.querySelectorAll('.grade-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.grade-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.gradeFilter = btn.dataset.grade;
    renderRoadmap();
  });
});

document.getElementById('btn-send-chat').addEventListener('click', sendChat);
document.getElementById('chat-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') sendChat();
});
document.getElementById('ai-subject').addEventListener('change', renderChat);
document.getElementById('btn-clear-chat').addEventListener('click', () => {
  const sub = document.getElementById('ai-subject').value;
  state.chats[sub] = [];
  saveLocal();
  renderChat();
});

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
  document.getElementById('note-front').value = '';
  document.getElementById('note-back').value = '';
  await syncToSQL();
  renderAll();
});
document.getElementById('btn-save-profile').addEventListener('click', async () => {
  state.profile = document.getElementById('profile-text').value;
  state.apiKey = document.getElementById('api-key').value.trim();
  updateAIBadge();
  await syncToSQL();
  alert('Đã lưu hồ sơ & API Key.');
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
