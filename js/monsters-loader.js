const MONSTER_DATA_VERSION = '20261223-1'; // CSV 수정 후 올리면 캐시 즉시 갱신
const MONSTER_CSV_URL = `./data/monsters.csv?v=${MONSTER_DATA_VERSION}`;

// 실제 index.html의 요소 ID에 맞게 수정하세요
const MONSTER_DOM = {
  monsterSelect: 'monster-select',
  partSelect: 'part-select',
  stateSelect: 'monster-state-select',
  physInput: 'phys-hitzone',
  elemInput: 'elem-hitzone',
  statusText: 'monster-status', // 선택 사항
};

// 한글 CSV 원본 헤더 그대로 사용
const REQUIRED_COLUMNS = [
  '몬스터', '부위', '세분',
  '참격', '타격', '탄환',
  '불', '물', '번개', '얼음', '용',
];

// 기존 계산기가 영문/한글 어느 쪽 키를 넘겨도 동작하도록 매핑
const ATTACK_TYPE_MAP = {
  slash: 'slash', '참격': 'slash',
  blunt: 'blunt', '타격': 'blunt',
  ammo: 'ammo', '탄환': 'ammo',
};

const ELEMENT_TYPE_MAP = {
  fire: 'fire', '불': 'fire',
  water: 'water', '물': 'water',
  thunder: 'thunder', '번개': 'thunder',
  ice: 'ice', '얼음': 'ice',
  dragon: 'dragon', '용': 'dragon',
  none: 'none', '무속성': 'none', '': 'none',
};

// 기존 DB / STATE 구조에 연결
window.DB = window.DB || {};
DB.monsters = { list: [], byName: {} };

window.STATE = window.STATE || {};
STATE.context = Object.assign({
  monsterName: '',
  partName: '',
  monsterState: '기본',
  useManualHitzone: false,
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

/** 평면 한글 CSV를 DB.monsters 계층 구조로 적재 (CSV 등장 순서 보존) */
function buildMonsterDB(headers, records) {
  const missing = REQUIRED_COLUMNS.filter((col) => !headers.includes(col));
  if (missing.length > 0) {
    throw new Error(`필수 컬럼 누락: ${missing.join(', ')}`);
  }

  const list = [];
  const byName = {};
  const seenKeys = new Set();

  for (const r of records) {
    const mName = r['몬스터'];
    const pName = r['부위'];
    const sName = r['세분'];

    if (!mName || !pName || !sName) {
      console.warn(`[monsters.csv:${r.__line}] 필수 키 누락으로 건너뜀`, r);
      continue;
    }

    const dupKey = `${mName}::${pName}::${sName}`;
    if (seenKeys.has(dupKey)) {
      console.warn(`[monsters.csv:${r.__line}] 중복 키(${dupKey}) -> 나중 행으로 덮어씀`);
    }
    seenKeys.add(dupKey);

    let monster = byName[mName];
    if (!monster) {
      monster = {
        name: mName,
        parts: [],
        partsByName: {},
      };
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

    const loc = `${r.__line}행 ${mName}/${pName}/${sName}`;
    part.states[sName] = {
      slash: parseNumberCell(r['참격'], `${loc}.참격`),
      blunt: parseNumberCell(r['타격'], `${loc}.타격`),
      ammo: parseNumberCell(r['탄환'], `${loc}.탄환`),
      fire: parseNumberCell(r['불'], `${loc}.불`),
      water: parseNumberCell(r['물'], `${loc}.물`),
      thunder: parseNumberCell(r['번개'], `${loc}.번개`),
      ice: parseNumberCell(r['얼음'], `${loc}.얼음`),
      dragon: parseNumberCell(r['용'], `${loc}.용`),
    };
  }

  return { list, byName };
}

/** 부위 변경 시 세분 폴백 우선순위: 유지 -> '기본' -> CSV 첫 번째 세분(단단함/달궈짐 등) */
function pickValidState(part, preferredState) {
  if (!part || !part.stateOrder.length) return '';
  if (preferredState && part.states[preferredState]) return preferredState;
  if (part.states['기본']) return '기본';
  return part.stateOrder[0];
}

/**
 * STATE.context 기준 육질 조회
 * ctx.attackType: 'slash'|'blunt'|'ammo' 또는 '참격'|'타격'|'탄환'
 * ctx.elementType: 'fire'|'water'|'thunder'|'ice'|'dragon'|'none' 또는 한글명
 */
function resolveMonsterHitzoneModifier(state, ctx = {}) {
  const { monsterName, partName, monsterState, useManualHitzone } = state.context;
  if (useManualHitzone || !monsterName) return null;

  const monster = DB.monsters.byName[monsterName];
  const part = monster?.partsByName[partName];
  if (!part) return null;

  const requestedState = monsterState || '기본';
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
    isWound: resolvedState.includes('상처'),
    isWeakSpot: resolvedState.includes('약점'),
    raw: hz,
    meta: {
      monsterName: monster.name,
      partName: part.name,
      requestedState,
      resolvedState,
      isFallback: requestedState !== resolvedState,
    },
  };
}

// 기존 resolveModifier 디스패처 내부 switch/case에 아래 분기를 추가하세요:
// case 'hitzone': return resolveMonsterHitzoneModifier(state, ctx);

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

function syncMonsterUI(onCalculate) {
  const partEl = document.getElementById(MONSTER_DOM.partSelect);
  const stateEl = document.getElementById(MONSTER_DOM.stateSelect);
  const physEl = document.getElementById(MONSTER_DOM.physInput);
  const elemEl = document.getElementById(MONSTER_DOM.elemInput);

  const monster = DB.monsters.byName[STATE.context.monsterName];
  if (!monster) {
    populateSelect(partEl, [{ value: '', label: '수동 입력' }], '');
    populateSelect(stateEl, [{ value: '', label: '-' }], '');
    setMonsterStatus('직접 입력 모드');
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

    const tags = [];
    if (mod.isWound) tags.push('상처 판정');
    if (mod.isWeakSpot) tags.push('약점 판정');
    setMonsterStatus(tags.join(' · '));
  }

  if (typeof onCalculate === 'function') onCalculate();
}

async function initMonsterData(onCalculate) {
  const monsterEl = document.getElementById(MONSTER_DOM.monsterSelect);
  const partEl = document.getElementById(MONSTER_DOM.partSelect);
  const stateEl = document.getElementById(MONSTER_DOM.stateSelect);
  const physEl = document.getElementById(MONSTER_DOM.physInput);
  const elemEl = document.getElementById(MONSTER_DOM.elemInput);

  try {
    const res = await fetch(MONSTER_CSV_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const text = await res.text();
    const { headers, records } = parseCSV(text);
    DB.monsters = buildMonsterDB(headers, records);

    if (monsterEl) {
      STATE.context.monsterName = populateSelect(
        monsterEl,
        [
          { value: '', label: '직접 입력' },
          ...DB.monsters.list.map((m) => ({ value: m.name, label: m.name })),
        ],
        STATE.context.monsterName
      );
      if (!STATE.context.monsterName) {
        STATE.context.partName = '';
        STATE.context.useManualHitzone = true;
      }
    }
  } catch (err) {
    console.error('[monsters.csv] 로딩 실패:', err);
    setMonsterStatus('CSV 로드 실패 (수동 입력 모드로 동작)');
    return;
  }

  monsterEl?.addEventListener('change', (e) => {
    STATE.context.monsterName = e.target.value;
    STATE.context.partName = '';
    STATE.context.useManualHitzone = !e.target.value;
    syncMonsterUI(onCalculate);
  });

  partEl?.addEventListener('change', (e) => {
    STATE.context.partName = e.target.value;
    STATE.context.useManualHitzone = false;
    syncMonsterUI(onCalculate);
  });

  stateEl?.addEventListener('change', (e) => {
    STATE.context.monsterState = e.target.value;
    STATE.context.useManualHitzone = false;
    syncMonsterUI(onCalculate);
  });

  const markManual = () => {
    STATE.context.useManualHitzone = true;
    setMonsterStatus('수동 수정됨');
  };
  physEl?.addEventListener('input', markManual);
  elemEl?.addEventListener('input', markManual);

  syncMonsterUI(onCalculate);
}

// 앱 초기화 시점에 호출: initMonsterData(calculateDamage);
