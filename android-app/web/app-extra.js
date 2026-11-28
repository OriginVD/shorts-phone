// 앱에서만 쓰는 기능: 링크로 영상 받기, 백그라운드 재생
// index.html(웹 재생기)은 그대로 두고, 앱을 만들 때 이 파일을 끼워 넣어요. (tools/prepare-web.js)
// index.html에 있는 video, items, order, pos, selected, dbRun, loadLibrary, parseName,
// renderList, setStatus, stop, next 를 그대로 써요.
(function () {
  const Cap = window.Capacitor;
  if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform()) return;
  try { setupAppExtras(Cap); }
  catch (e) { setStatus('앱 기능을 켜지 못했어요: ' + (e && e.message)); }
})();

function setupAppExtras(Cap) {
  const registerPlugin = (window.capacitorExports && window.capacitorExports.registerPlugin) || Cap.registerPlugin;
  const Dl = registerPlugin('ShortsDownloader');

  // ---------------- 화면 ----------------
  const style = document.createElement('style');
  style.textContent = `
    #linkRow input {
      flex: 1; min-width: 0; height: 44px; border: 0; border-radius: 10px; padding: 0 12px;
      background: var(--card); color: var(--text); font: inherit;
    }
    #linkRow input::placeholder { color: var(--dim); }
    #linkRow button { flex: none; }`;
  document.head.append(style);

  const row = document.createElement('div');
  row.className = 'row';
  row.id = 'linkRow';
  row.innerHTML = `<input id="linkInput" type="url" inputmode="url" placeholder="틱톡·유튜브 링크 붙여넣기 (여러 개 가능)">
    <button class="main" id="btnLink">⬇ 받기</button>`;
  document.getElementById('btnPick').closest('.row').after(row);

  const input = document.getElementById('linkInput');
  const btn = document.getElementById('btnLink');

  // ---------------- 링크로 받기 ----------------
  // 받기는 앱(안드로이드) 쪽에서 한 줄로 차례차례 해요. 여기서는 몇 개 남았는지만 세요.
  let waiting = 0;
  let lastPct = 0;
  const findUrls = text => [...new Set(String(text || '').match(/https?:\/\/[^\s"'<>]+/g) || [])];

  function showProgress() {
    if (waiting === 0) return;
    setStatus(`받는 중... ${lastPct}%` + (waiting > 1 ? ` · ${waiting - 1}개 기다리는 중` : '') + ' (앱을 나가도 계속 받아요)');
  }
  function updateButton() { btn.textContent = waiting > 0 ? '✕ 취소' : '⬇ 받기'; }

  Dl.addListener('progress', p => {
    lastPct = Math.max(0, Math.min(100, Math.round(p.percent)));
    showProgress();
  });

  // 받은 파일을 보관함에 넣는 일은 한 번에 하나씩
  let importChain = Promise.resolve();
  const importFile = r => (importChain = importChain.then(() => importOne(r)).catch(() => {}));

  async function importOne(r) {
    try {
      if (items.some(it => it.name === r.name)) {
        setStatus('이 영상은 이미 들어 있어요.');
        return;
      }
      // 경로의 글자(#, ?, %, 공백 등)를 주소용으로 바꿔야 파일을 제대로 읽어요
      const safePath = '/' + r.path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
      const res = await fetch(Cap.convertFileSrc(safePath));
      if (!res.ok) throw new Error(`받은 파일을 읽지 못했어요 (${res.status})`);
      let blob = await res.blob();
      if (blob.size === 0 || (r.size && blob.size !== r.size)) {
        throw new Error(`받은 파일을 다 읽지 못했어요 (${blob.size}/${r.size})`);
      }
      if (/\.mp4$/i.test(r.name)) blob = new Blob([blob], { type: 'video/mp4' });
      await dbRun('readwrite', s => s.put({ name: r.name, blob, added: Date.now() }));

      if (pos >= 0) {
        // 재생 중이면 다시 불러오지 않고(재생이 끊겨요) 목록 맨 위에 끼워 넣고, 지금 재생 순서 끝에 붙여요
        items.unshift({ name: r.name, url: URL.createObjectURL(blob), ...parseName(r.name) });
        order = order.map(i => i + 1);
        order.push(0);
        selected += 1;
        renderList();
      } else {
        await loadLibrary();
      }
    } catch (e) {
      setStatus(e && e.name === 'QuotaExceededError'
        ? '저장하지 못했어요. 핸드폰 저장 공간이 부족한지 확인해 주세요.'
        : '받은 영상을 넣지 못했어요. ' + ((e && e.message) || ''));
      return; // 파일은 남겨 두고 다음에 앱을 켤 때 다시 넣어 봐요
    }
    Dl.remove({ path: r.path }).catch(() => {});
  }

  function addLinks(text) {
    const urls = findUrls(text);
    if (urls.length === 0) { setStatus('링크를 찾지 못했어요. https:// 로 시작하는 주소를 넣어 주세요.'); return; }
    input.value = '';
    if (waiting === 0) { lastPct = 0; setStatus('받을 준비 중... (처음 한 번은 조금 걸려요)'); }
    for (const url of urls) {
      waiting++;
      Dl.download({ url })
        .then(r => importFile(r))
        .catch(e => {
          if (e && e.code === 'CANCELED') setStatus('받기를 취소했어요.');
          else setStatus((e && e.message) || '받지 못했어요.');
        })
        .finally(() => {
          waiting--;
          lastPct = 0;
          updateButton();
          if (waiting > 0) showProgress();
          else if (/^받(는 중|을 준비)/.test($('status').textContent)) setStatus('다 받았어요! 맨 위에 넣었어요.');
        });
    }
    updateButton();
    showProgress();
  }

  btn.onclick = () => {
    if (waiting > 0) { Dl.cancel(); return; }
    addLinks(input.value);
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { input.blur(); addLinks(input.value); } });

  // 다른 앱에서 "공유"로 링크를 보내면 바로 받아요
  const onShared = text => {
    if (!text) return;
    if (window.appShowTab) window.appShowTab('get');
    addLinks(text);
  };
  Dl.getSharedText().then(r => onShared(r.text)).catch(() => {});
  Dl.addListener('shared', r => onShared(r.text));

  // 앱이 꺼져 있는 사이에 다 받은 파일이 있으면 넣어요
  Dl.listDone().then(r => (r.files || []).forEach(importFile)).catch(() => {});

  // ---------------- 백그라운드 재생 ----------------
  // 재생 상태를 앱에 알려 주면, 앱을 나가도 알림창에 [재생·일시정지] [다음] [정지]가 떠요.
  let lastReport = '';
  function report() {
    const active = pos >= 0;
    const state = {
      active,
      playing: active && !video.paused,
      title: active && items[order[pos]] ? items[order[pos]].title : '',
    };
    const key = JSON.stringify(state);
    if (key === lastReport) return;
    lastReport = key;
    Dl.setPlayback(state).catch(() => {});
  }
  ['play', 'playing', 'pause', 'emptied', 'loadedmetadata'].forEach(ev => video.addEventListener(ev, report));

  // 화면이 꺼지거나 앱이 뒤로 가면 안드로이드가 영상을 멈출 때가 있어서, 내가 멈춘 게 아니면 다시 틀어요
  let userPaused = false;
  video.addEventListener('play', () => { userPaused = false; });
  // 폰은 앱이 뒤로 가기 "직전"에 먼저 영상을 멈추기도 해서, 멈춘 뒤 잠깐 동안 화면이 숨겨지면 다시 틀어요
  let systemPausedAt = 0;
  function tryResume() {
    if (document.hidden && pos >= 0 && video.paused && !video.ended && !userPaused) video.play().catch(() => {});
  }
  video.addEventListener('pause', () => {
    if (pos < 0 || video.ended || userPaused) return;
    systemPausedAt = Date.now();
    [300, 1000, 2500].forEach(ms => setTimeout(tryResume, ms));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && Date.now() - systemPausedAt < 3000) tryResume();
  });
  // 앞에서 직접 누른 일시정지는 그대로 둬요
  document.getElementById('btnPlay').addEventListener('click', () => { if (!video.paused) userPaused = true; }, true);
  video.addEventListener('click', () => { if (!video.paused) userPaused = true; }, true);

  // 폰이 못 트는 형식이면 알려 주고 다음 영상으로 넘어가요
  video.addEventListener('error', () => {
    if (pos < 0 || !video.getAttribute('src')) return;
    const it = items[order[pos]];
    setStatus(`"${it ? it.title : '이 영상'}"은(는) 이 폰에서 재생할 수 없는 형식이에요. 목록에서 지우고 다시 받아 주세요.`);
    setTimeout(() => { if (pos >= 0) next(); }, 1500);
  });

  // ---------------- 소리 키우기 ----------------
  // 영상 자체가 작게 녹음된 경우가 많아서, 볼륨 100% 위로 더 키울 수 있게 해요. (1배 → 1.5배 → 2배 → 3배)
  // 처음 켤 때만 Web Audio로 연결해요. 1배일 때는 연결하지 않아서 지금과 똑같이 재생돼요.
  const BOOSTS = [1, 1.5, 2, 3];
  let boost = Number(localStorage.getItem('shorts-boost')) || 1;
  if (!BOOSTS.includes(boost)) boost = 1;
  let audioCtx = null, gainNode = null;

  function applyBoost() {
    if (boost > 1 && !audioCtx) {
      try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const source = audioCtx.createMediaElementSource(video);
        gainNode = audioCtx.createGain();
        // 너무 키우면 소리가 찢어지지 않게 살짝 눌러 줘요
        const limiter = audioCtx.createDynamicsCompressor();
        limiter.threshold.value = -3;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.1;
        source.connect(gainNode).connect(limiter).connect(audioCtx.destination);
      } catch (e) {
        audioCtx = null;
        boost = 1;
        setStatus('이 폰에서는 소리 키우기를 쓸 수 없어요.');
      }
    }
    if (gainNode) gainNode.gain.value = boost;
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    boostBtn.textContent = `🔊 ${boost}배`;
    boostBtn.classList.toggle('on', boost > 1);
  }

  const boostBtn = document.createElement('button');
  boostBtn.className = 'toggle';
  boostBtn.id = 'btnBoost';
  document.getElementById('volVal').after(boostBtn);
  boostBtn.onclick = () => {
    boost = BOOSTS[(BOOSTS.indexOf(boost) + 1) % BOOSTS.length];
    localStorage.setItem('shorts-boost', String(boost));
    applyBoost();
  };
  // 오디오 연결은 재생이 시작될 때 해요 (폰이 그 전에는 소리를 막을 수 있어서)
  video.addEventListener('play', () => applyBoost());
  boostBtn.textContent = `🔊 ${boost}배`;
  boostBtn.classList.toggle('on', boost > 1);

  Dl.addListener('media', ({ action }) => {
    if (action === 'toggle') {
      if (pos < 0) return;
      if (video.paused) video.play().catch(() => {});
      else { userPaused = true; video.pause(); }
    } else if (action === 'next') {
      next();
    } else if (action === 'stop') {
      userPaused = true;
      stop();
    }
    report();
  });
}
