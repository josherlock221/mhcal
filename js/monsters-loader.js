const MONSTER_DATA_VERSION = '20261223-3'; // CSV 수정 후 올리면 캐시 즉시 갱신
const MONSTER_CSV_URL = `./data/monsters.csv?v=${MONSTER_DATA_VERSION}`;

// 실제 HTML 요소 ID에 맞춘 매핑
const MONSTER_DOM = {
  monsterSelect: 'monsterSelect',
  partSelect: 'monsterPartSelect',
  stateSelect: 'monsterSubPartSelect',
  physInput: 'physHitzone',
  elemInput: 'elemHitzone',
  statusText: 'monsterDataStatus',
};

// monsters.csv 12개 컬럼 헤더
const REQUIRED_COLUMNS = [
  'id', 'name', 'part1', 'part2',
  'slash', 'blunt', 'shot',
  'fire', 'water', 'thunder', 'ice', 'dragon',
];

// 기존 계산기가 영문/한글 어느 쪽 키를 넘겨도 동작하도록 매핑
const ATTACK_TYPE_MAP = {
  slash: 'slash', '참격': 'slash',
  blunt: 'blunt', '타격': 'blunt',
  shot: 'shot', ammo: 'shot', '탄환': 'shot', '탄': 'shot',
};

const ELEMENT_TYPE_MAP = {
  fire: 'fire', '불': 'fire',
  water: 'water', '물': 'water',
  thunder: 'thunder', '번개': 'thunder',
  ice: 'ice', '얼음': 'ice',
  dragon: 'dragon', '용': 'dragon',
  none: 'none', '무속성': 'none', '': 'none',
};

// 기존 DB / STATE 구조에 연결 (내부 하드코딩 데이터 없음)
window.DB = window.DB || {};
DB.monsters = { list: [], byId: {}, byName: {} };

window.STATE = window.STATE || {};
STATE.context = Object.assign({
  monsterId: '',
  monsterName: '',
  partName: '',
  monsterState: '',
  useManualHitzone: true,
}, STATE.context);

/** RFC-4180 호환 CSV 파서 (UTF-8 BOM, 따옴표, CRLF 대응) */
function parseCSV(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  if (nonEmpty.length === 0) return { headers: [], records: [] };

  const headers = nonEmpty[0].map((h) => h.trim());
  const records = nonEmpty.slice(1).map((cols, idx) => {
    const obj = { __line: idx + 2 };
    headers.forEach((h, i) => {
      obj[h] = (cols[i] ?? '').trim();
    });
    return obj;
  });

  return { headers, records };
}

function parseNumberCell(raw, label, fallback = 0) {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') {
    console.warn(`[monsters.csv] 빈 숫자 셀 (${label}) -> ${fallback}`);
    return fallback;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    console.warn(`[monsters.csv] 잘못된 숫자 값 (${label}: "${trimmed}") -> ${fallback}`);
    return fallback;
  }
  return num;
}

/** 12컬럼 영문 CSV를 DB.monsters 계층 구조로 적재 (CSV 줄 순서 그대로 보존) */
function buildMonsterDB(headers, records) {
  const missing = REQUIRED_COLUMNS.filter((col) => !headers.includes(col));
  if (missing.length > 0) {
    throw new Error(`필수 컬럼 누락: ${missing.join(', ')}`);
  }

  const list = [];
  const byId = {};
  const byName = {};
  const seenKeys = new Set();

  for (const r of records) {
    const id = r['id'];
    const mName = r['name'];
    const pName = r['part1'];
    const sName = r['part2'];

    if (!id || !mName || !pName || !sName) {
      console.warn(`[monsters.csv:${r.__line}] 필수 키 누락으로 건너뜀`, r);
      continue;
    }

    const dupKey = `${id}::${pName}::${sName}`;
    if (seenKeys.has(dupKey)) {
      console.warn(`[monsters.csv:${r.__line}] 중복 키(${dupKey}) -> 나중 행으로 덮어씀`);
    }
    seenKeys.add(dupKey);

    let monster = byId[id];
    if (!monster) {
      monster = {
        id,
        name: mName,
        parts: [],
        partsByName: {},
      };
      byId[id] = monster;
      byName[mName] = monster;
      list.push(monster);
    }

    let part = monster.partsByName[pName];
    if (!part) {
      part = {
        name: pName,
        stateOrder: [],
        states: {},
      };
      monster.partsByName[pName] = part;
      monster.parts.push(part);
    }

    if (!part.states[sName]) {
      part.stateOrder.push(sName);
    }

    const loc = `${r.__line}행 ${id}/${pName}/${sName}`;
    part.states[sName] = {
      slash: parseNumberCell(r['slash'], `${loc}.slash`),
      blunt: parseNumberCell(r['blunt'], `${loc}.blunt`),
      shot: parseNumberCell(r['shot'], `${loc}.shot`),
      fire: parseNumberCell(r['fire'], `${loc}.fire`),
      water: parseNumberCell(r['water'], `${loc}.water`),
      thunder: parseNumberCell(r['thunder'], `${loc}.thunder`),
      ice: parseNumberCell(r['ice'], `${loc}.ice`),
      dragon: parseNumberCell(r['dragon'], `${loc}.dragon`),
    };
  }

  return { list, byId, byName };
}

/** 부위 변경 시 세분 폴백: 현재 상태 유지 -> '기본' -> CSV 첫 번째 행 상태 */
function pickValidState(part, preferredState) {
  if (!part || !part.stateOrder.length) return '';
  if (preferredState && part.states[preferredState]) return preferredState;
  if (part.states['기본']) return '기본';
  return part.stateOrder[0];
}

/** STATE.context 기준 육질 조회 (상처/약점 자동 매핑 없음) */
function resolveMonsterHitzoneModifier(state, ctx = {}) {
  const { monsterId, monsterName, partName, monsterState, useManualHitzone } = state.context;
  if (useManualHitzone || (!monsterId && !monsterName)) return null;

  const monster = DB.monsters.byId[monsterId] || DB.monsters.byName[monsterName];
  const part = monster?.partsByName[partName];
  if (!part) return null;

  const requestedState = monsterState || '';
  const resolvedState = pickValidState(part, requestedState);
  const hz = part.states[resolvedState];
  if (!hz) return null;

  const attackKey = ATTACK_TYPE_MAP[ctx.attackType] || 'slash';
  const elemKey = ELEMENT_TYPE_MAP[ctx.elementType] || 'none';

  const physHitzone = hz[attackKey] ?? 0;
  const elemHitzone = elemKey !== 'none' ? (hz[elemKey] ?? 0) : 0;

  return {
    category: 'hitzone',
    physHitzone,
    elemHitzone,
    physMult: physHitzone / 100,
    elemMult: elemHitzone / 100,
    raw: hz,
    meta: {
      monsterId: monster.id,
      monsterName: monster.name,
      partName: part.name,
      requestedState,
      resolvedState,
      isFallback: Boolean(requestedState) && requestedState !== resolvedState,
    },
  };
}

function populateSelect(el, items, preferredValue) {
  if (!el) return '';
  el.textContent = '';
  for (const { value, label } of items) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    el.appendChild(opt);
  }
  const exists = items.some((item) => item.value === preferredValue);
  el.value = exists ? preferredValue : (items[0]?.value ?? '');
  return el.value;
}

function setMonsterStatus(msg) {
  const el = document.getElementById(MONSTER_DOM.statusText);
  if (el) el.textContent = msg;
}

function syncMonsterUI(shouldCalculate = true) {
  const partEl = document.getElementById(MONSTER_DOM.partSelect);
  const stateEl = document.getElementById(MONSTER_DOM.stateSelect);
  const physEl = document.getElementById(MONSTER_DOM.physInput);
  const elemEl = document.getElementById(MONSTER_DOM.elemInput);

  const monster = DB.monsters.byId[STATE.context.monsterId];
  if (!monster) {
    populateSelect(partEl, [{ value: '', label: '수동 입력' }], '');
    populateSelect(stateEl, [{ value: '', label: '-' }], '');
    setMonsterStatus('직접 입력 모드');
    if (shouldCalculate && typeof calculateDamage === 'function') calculateDamage();
    return;
  }

  const partName = populateSelect(
    partEl,
    monster.parts.map((p) => ({ value: p.name, label: p.name })),
    STATE.context.partName
  );
  STATE.context.partName = partName;

  const part = monster.partsByName[partName];
  const preferredState = pickValidState(part, STATE.context.monsterState);
  const resolvedState = populateSelect(
    stateEl,
    (part?.stateOrder || []).map((s) => ({ value: s, label: s })),
    preferredState
  );
  STATE.context.monsterState = resolvedState;

  const currentCtx = {
    attackType: typeof getCurrentAttackType === 'function' ? getCurrentAttackType() : 'slash',
    elementType: typeof getCurrentElementType === 'function' ? getCurrentElementType() : 'none',
  };

  const mod = resolveMonsterHitzoneModifier(STATE, currentCtx);
  if (mod) {
    if (physEl) physEl.value = mod.physHitzone;
    if (elemEl) elemEl.value = mod.elemHitzone;
    setMonsterStatus(`${partName} · ${resolvedState}`);
  }

  if (shouldCalculate && typeof calculateDamage === 'function') calculateDamage();
}

// HTML 인라인 이벤트 핸들러 (onchange / oninput)
window.onMonsterSelectChange = function (shouldCalculate = true) {
  const monsterEl = document.getElementById(MONSTER_DOM.monsterSelect);
  const id = monsterEl ? monsterEl.value : '';
  const monster = DB.monsters.byId[id];

  STATE.context.monsterId = id;
  STATE.context.monsterName = monster ? monster.name : '';
  STATE.context.partName = '';
  STATE.context.monsterState = '';
  STATE.context.useManualHitzone = !id;

  syncMonsterUI(shouldCalculate);
};

window.onMonsterPartSelectChange = function (shouldCalculate = true) {
  const partEl = document.getElementById(MONSTER_DOM.partSelect);
  STATE.context.partName = partEl ? partEl.value : '';
  STATE.context.useManualHitzone = false;

  syncMonsterUI(shouldCalculate);
};

window.applyMonsterPartHitzone = function (shouldCalculate = true) {
  const stateEl = document.getElementById(MONSTER_DOM.stateSelect);
  STATE.context.monsterState = stateEl ? stateEl.value : '';
  STATE.context.useManualHitzone = false;

  syncMonsterUI(shouldCalculate);
};

window.onManualHitzoneInput = function () {
  STATE.context.useManualHitzone = true;
  setMonsterStatus('수동 수정됨');
  if (typeof calculateDamage === 'function') calculateDamage();
};

async function initMonsterData(onCalculate) {
  const monsterEl = document.getElementById(MONSTER_DOM.monsterSelect);

  try {
    const res = await fetch(MONSTER_CSV_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const text = await res.text();
    const { headers, records } = parseCSV(text);
    DB.monsters = buildMonsterDB(headers, records);

    if (monsterEl) {
      const items = [
        { value: '', label: '직접 입력' },
        ...DB.monsters.list.map((m) => ({ value: m.id, label: m.name })),
      ];
      const selectedId = populateSelect(monsterEl, items, STATE.context.monsterId);
      STATE.context.monsterId = selectedId;
      STATE.context.monsterName = selectedId ? (DB.monsters.byId[selectedId]?.name || '') : '';
      STATE.context.useManualHitzone = !selectedId;
    }
  } catch (err) {
    console.error('[monsters.csv] 로딩 실패:', err);
    if (monsterEl) {
      populateSelect(monsterEl, [{ value: '', label: '직접 입력' }], '');
    }
    STATE.context.monsterId = '';
    STATE.context.monsterName = '';
    STATE.context.partName = '';
    STATE.context.monsterState = '';
    STATE.context.useManualHitzone = true;
    setMonsterStatus('CSV 로드 실패 (직접 입력 모드)');
  }

  syncMonsterUI(false);
  if (typeof onCalculate === 'function') onCalculate();
}

// 앱 초기화 시점에 호출: initMonsterData(calculateDamage);