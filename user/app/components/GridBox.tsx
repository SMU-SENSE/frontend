'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { ElementType } from 'react';
import {
  Sparkles,
  Clock,
  Star,
  Siren,
  User,
  Utensils,
  Building,
  PersonStanding,
  UserRoundArrowLeft,
  Heart,
  Plus,
  MessageCircle,
  Languages,
  Shapes,
} from 'lucide-react';
import { CardPicture } from './AacSymbol';
import { MAX_COMPOSED_WORDS, symbolColor } from '@/lib/witalk';
import { tts } from '@/lib/tts';
import { symbolService, SymbolCard } from '@/services/symbolService';
import {
  boardService,
  hasDeviceToken,
  toMenuCategories,
  toSymbolItems,
} from '@/services/boardService';

/** 기기 연결(코드 입력)을 했으면 태블릿용 /device/board 를 씀.
 *  목 모드이거나 연결 전이면 예전 방식(/symbols, /categories) 그대로. */
const shouldUseDeviceBoard = (): boolean => !isMock('symbols') && hasDeviceToken();
import { isMock } from '@/lib/mockSwitch'; // API 별 목/실제 스위치
import { toApiError, type ApiErrorInfo } from '@/lib/apiError';
import { apiClient } from '@/lib/apiClient';
import { currentPairing, storage } from '@/lib/storage';
import { API_ENDPOINTS } from '@/constants/apiEndpoint';
import { useWords, type SelectedSymbol } from './AISentence'; // 고른 단어 공용 보관함
import styles from './GridBox.module.css';

/* ───────────── 격자 설정 (보호자 앱에서 정함) ───────────── */

export type GridSize = 2 | 3 | 4;

const GRID_SIZES: GridSize[] = [2, 3, 4];
const DEFAULT_GRID_SIZE: GridSize = 4;
const CACHE_KEY = 'aac.gridSize';
const POLL_MS = 30_000;

/** 2, 3, 4 중 하나면 그 값을, 아니면 null
 *  3, "3", "GRID_3X3"(백엔드) 처럼 와도 첫 숫자를 읽음 */
const toGridSize = (value: unknown): GridSize | null => {
  if (value === null || value === undefined) return null;
  const match = String(value).match(/\d/);
  const num = match ? Number(match[0]) : NaN;
  return GRID_SIZES.includes(num as GridSize) ? (num as GridSize) : null;
};


/* ───────────── 카테고리 목록 (한 곳에서 관리) ─────────────
 * key   : 데이터의 category 값 (mockdata / 백엔드와 같아야 함)
 * name  : 화면에 보이는 이름
 * href  : 주소
 * color : 카드 색
 * icon  : 왼쪽 메뉴 아이콘 (lucide-react)
 *
 * layout.tsx 의 왼쪽 메뉴도 이 목록을 가져다 씀.
 * 카테고리를 추가할 땐 여기 한 줄만 넣으면 메뉴와 색이 같이 따라옴.
 * 나중에 GET /api/v1/categories 로 바꿀 자리이기도 함.
 * ------------------------------------------------------ */

export interface CategoryInfo {
  key: string;
  name: string;
  href: string;
  color: string;
  icon: ElementType;
}

/** 목록에 없는 카테고리가 생겼을 때 쓸 기본 아이콘 */
const DEFAULT_ICON: ElementType = Shapes;

/* 보호자 앱에서 아이콘을 고르면 서버는 "Utensils" 같은 이름(문자열)을 보냄.
 * 그림 자체는 보낼 수 없으므로, 이름 → 실제 아이콘으로 바꿔주는 표가 필요함.
 * 보호자 앱에서 고를 수 있는 아이콘을 여기에 등록해두면 됨. */
const ICON_BY_NAME: Record<string, ElementType> = {
  Sparkles,
  Clock,
  Star,
  Siren,
  User,
  Utensils,
  Building,
  PersonStanding,
  UserRoundArrowLeft,
  Heart,
  Plus,
  MessageCircle,
  Languages,
  Shapes,
};

/** "utensils", "UTENSILS" 처럼 와도 찾게 해줌 */
const findIcon = (name: unknown): ElementType | null => {
  if (typeof name !== 'string' || !name) return null;

  if (ICON_BY_NAME[name]) return ICON_BY_NAME[name];

  const lower = name.toLowerCase();
  const matched = Object.keys(ICON_BY_NAME).find(
    (key) => key.toLowerCase() === lower
  );

  return matched ? ICON_BY_NAME[matched] : null;
};

export const CATEGORIES: CategoryInfo[] = [
  { key: 'recommend',    name: '추천',        href: '/home',           color: '#E6F7F1', icon: Sparkles },
  { key: 'recent',       name: '최근',        href: '/recent',         color: '#F0F0F4', icon: Clock },
  { key: 'favorite',     name: '즐겨찾기',     href: '/favorite',       color: '#FFFBEC', icon: Star },
  { key: 'red',          name: '긴급어',      href: '/red',             color: '#FFF0F0', icon: Siren },
  { key: 'person',       name: '사람',        href: '/person',          color: '#FFF5EE', icon: User },
  { key: 'food',         name: '음식',        href: '/food',           color: '#FFFBEC', icon: Utensils },
  { key: 'time',         name: '장소',        href: '/time',           color: '#FFFBEC', icon: Building },
  { key: 'body',         name: '신체',        href: '/body',           color: '#FFFBEC', icon: PersonStanding },
  { key: 'action',       name: '행동',        href: '/action',         color: '#EDFBF5', icon: UserRoundArrowLeft },
  { key: 'emotion',      name: '감정',        href: '/emotion',        color: '#EDF8FD', icon: Heart },
  { key: 'description',  name: '설명',        href: '/description',    color: '#EDF8FD', icon: Plus },
  { key: 'conversation', name: '대화',        href: '/conversation',   color: '#F0F1FF', icon: MessageCircle },
  { key: 'grammar',      name: '문법',        href: '/grammar',        color: '#F5F6F5', icon: Languages },
];

/** key 로 카테고리를 빠르게 찾기 위한 표 */
const CATEGORY_BY_KEY: Record<string, CategoryInfo> = Object.fromEntries(
  CATEGORIES.map((item) => [item.key, item])
);

/** 주소(/food)로 카테고리를 찾기 위한 표 */
const CATEGORY_BY_HREF: Record<string, CategoryInfo> = Object.fromEntries(
  CATEGORIES.map((item) => [item.href, item])
);

/** 화면 이름(음식)으로도 찾을 수 있게 */
const CATEGORY_BY_NAME: Record<string, CategoryInfo> = Object.fromEntries(
  CATEGORIES.map((item) => [item.name, item])
);

/** 목록에 없는 카테고리일 때 쓸 색들 */
const FALLBACK_PALETTE = [
  '#EDF8FD',
  '#FFFBEC',
  '#EDFBF5',
  '#F0F1FF',
  '#FFF5EE',
  '#FFF0F0',
  '#EEF4FF',
  '#F7F1FF',
];

/** 이름이 같으면 항상 같은 색이 나오도록 글자를 숫자로 바꿈 */
const hashToIndex = (value: string): number => {
  let sum = 0;
  for (let i = 0; i < value.length; i += 1) {
    sum += value.charCodeAt(i);
  }
  return sum % FALLBACK_PALETTE.length;
};

/** '/food', 'FOOD', ' 음식 ' 같은 값을 비교하기 좋게 다듬음 */
const normalize = (value: string): string =>
  value.trim().toLowerCase().replace(/^\//, '').replace(/-word$/, '');

/* ───────────── 카테고리를 백엔드에서 받아오기 ─────────────
 * 서버 응답이 오기 전에는 위 CATEGORIES 를 쓰고,
 * 응답이 오면 그걸로 갈아끼움. 실패하면 위 목록 그대로 사용.
 *
 * 보호자 앱에서 카테고리를 추가하면 색과 아이콘도 같이 정하는데,
 * 색은 그대로 받아 쓰고 아이콘은 이름(문자열)을 받아서 표에서 찾음.
 * ------------------------------------------------------ */

/* 백엔드 카테고리 code → 프론트 key
 * 백엔드: FOOD, EMOTION, PEOPLE, PLACE, EMERGENCY, SOCIAL, TIME, ENDING, BODY
 * 프론트 key 가 다른 것만 적어두면 됨 (나머지는 소문자로 바꿔서 씀).
 * TIME(시간)은 프론트 /time(장소)과 겹쳐서 clock 으로 뺌. */
const BACKEND_CODE_TO_KEY: Record<string, string> = {
  FOOD: 'food',
  EMOTION: 'emotion',
  PEOPLE: 'person',
  PLACE: 'time',
  EMERGENCY: 'red',
  SOCIAL: 'conversation',
  ENDING: 'grammar',
  BODY: 'body',
  TIME: 'clock',
};

/** 서버에 없는 화면 전용 카테고리 (항상 메뉴 맨 앞에 둠) */
const VIRTUAL_CATEGORY_KEYS = ['recommend', 'recent', 'favorite'];

/** 'FOOD' → 'food', 'PEOPLE' → 'person'. 모르는 값이면 null */
const fromBackendCode = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value) return null;
  return BACKEND_CODE_TO_KEY[value.trim().toUpperCase()] ?? null;
};

/** 서버가 준 카테고리 한 개를 화면에서 쓰는 모양으로 바꿈 */
const toCategoryInfo = (item: any): CategoryInfo | null => {
  if (item?.active === false) return null;

  // 백엔드 code(FOOD)를 프론트 key(food)로 바꿈
  const rawKey = item?.code ?? item?.key ?? item?.categoryKey ?? item?.slug ?? '';
  const key = fromBackendCode(rawKey) ?? normalize(String(rawKey));
  const name = item?.name ?? item?.title ?? item?.categoryName ?? key;

  if (!key) return null;

  // 이미 아는 카테고리면 주소와 색을 그대로 씀
  const known = CATEGORY_BY_KEY[key];

  return {
    key,
    name,
    // 보호자 앱에서 정한 색
    color:
      item?.color ??
      item?.colorCode ??
      item?.bgColor ??
      known?.color ??
      FALLBACK_PALETTE[hashToIndex(key)],
    // 서버가 주소를 줄 리는 없으니 규칙으로 만듦
    href: known?.href ?? `/${key}`,
    // 보호자 앱에서 고른 아이콘 이름을 실제 아이콘으로 바꿈
    icon:
      findIcon(item?.icon ?? item?.iconName ?? item?.iconKey) ??
      known?.icon ??
      DEFAULT_ICON,
  };
};

/**
 * 카테고리 목록을 돌려줌.
 * layout.tsx 의 왼쪽 메뉴와 GridBox 의 카드 색이 이걸 씀.
 */
export function useCategories(): CategoryInfo[] {
  const [categories, setCategories] = useState<CategoryInfo[]>(CATEGORIES);

  useEffect(() => {
    // 목/실제는 symbolService 안에서 골라짐 (lib/mockSwitch.ts)
    const fetchCategories = async () => {
      try {
        // 기기 연결했으면 보드의 카테고리, 아니면 /categories
        // (둘 다 { success, data } 를 벗긴 배열로 옴)
        const raw = shouldUseDeviceBoard()
          ? toMenuCategories(await boardService.getBoard())
          : await symbolService.getCategories();

        const serverList = (Array.isArray(raw) ? [...raw] : [])
          .sort((a: any, b: any) => (a?.displayOrder ?? 0) - (b?.displayOrder ?? 0))
          .map(toCategoryInfo)
          .filter((item): item is CategoryInfo => item !== null)
          .filter((item) => !VIRTUAL_CATEGORY_KEYS.includes(item.key));

        // 빈 배열이 오면 기본 목록을 그대로 둠 (메뉴가 사라지지 않게)
        if (serverList.length === 0) return;

        // 추천/최근/즐겨찾기는 서버에 없으니 앞에 붙임
        const virtual = CATEGORIES.filter((item) =>
          VIRTUAL_CATEGORY_KEYS.includes(item.key)
        );
        setCategories([...virtual, ...serverList]);
      } catch (error) {
        console.warn('카테고리 불러오기 실패, 기본 목록 사용:', error);
      }
    };

    void fetchCategories();
  }, []);

  return categories;
}

/* ───────────── 서버/목 데이터에서 값 꺼내기 ─────────────
 * 백엔드 필드 이름이 확정 전이라, 흔히 쓰는 이름을 전부 확인함.
 * ------------------------------------------------------ */

/** 카드에 보여줄 단어 */
const getWordText = (item: any): string =>
  item?.name ??
  item?.symbolName ??
  item?.text ??
  item?.word ??
  item?.label ??
  item?.title ??
  item?.symbol ??
  '';

/** 이 상징이 속한 카테고리 이름 */
const getCategoryName = (item: any): string =>
  item?.categoryCode ?? // 백엔드: 'FOOD'
  item?.category ?? // 목데이터: 'food'
  item?.categoryName ??
  item?.category_name ??
  item?.categoryTitle ??
  item?.group ??
  '';

/** 카드 그림 주소 */
const getImageUrl = (item: any): string | undefined =>
  item?.imageUrl ?? item?.image ?? item?.imgUrl ?? item?.icon ?? undefined;

/** 주소나 이름으로 들어와도 데이터의 category 값(key)으로 바꿔줌 */
const toCategoryKey = (value: string): string => {
  const fromCode = fromBackendCode(value);
  if (fromCode) return fromCode;

  const found =
    CATEGORY_BY_KEY[value] ??
    CATEGORY_BY_NAME[value] ??
    CATEGORY_BY_HREF[value] ??
    CATEGORY_BY_KEY[normalize(value)];

  return found ? found.key : normalize(value);
};

/** 카드 색
 *  1) 상징 자체에 색이 있으면 그 색
 *  2) 카테고리 색 (보호자 앱에서 정한 색이 여기로 들어옴)
 *  3) 둘 다 없으면 이름 기준 색
 *
 *  colorByKey 는 지금 화면이 쓰는 카테고리 목록에서 만든 표라서,
 *  보호자 앱에서 색을 바꾸면 카드 색도 같이 바뀜.
 */
const getColor = (item: any, colorByKey: Record<string, string>): string => {
  if (item?.color) return item.color;

  const raw = getCategoryName(item);
  if (!raw) return FALLBACK_PALETTE[0];

  const key = toCategoryKey(raw);
  if (colorByKey[key]) return colorByKey[key];

  return symbolColor(item?.categoryName) ?? FALLBACK_PALETTE[hashToIndex(key)];
};

/* ───────────── 색 계산 ─────────────
 * 연한 색(#FFFBEC)에서 같은 계열의 진한 색을 만들어냄.
 * CSS 의 hsl(from ...) 문법은 브라우저가 못 읽으면 흰색이 되어버려서
 * 여기서 직접 계산함.
 * ------------------------------------ */

/** '#FFFBEC' → { h: 44, s: 100, l: 96 } */
const hexToHsl = (hex: string): { h: number; s: number; l: number } | null => {
  const clean = hex.replace('#', '').trim();

  // 3자리(#FFF)도 6자리로 늘려서 처리
  const full =
    clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;

  if (full.length !== 6) return null;

  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;

  if ([r, g, b].some((v) => Number.isNaN(v))) return null;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const diff = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;

  if (diff !== 0) {
    s = diff / (1 - Math.abs(2 * l - 1));

    if (max === r) h = ((g - b) / diff) % 6;
    else if (max === g) h = (b - r) / diff + 2;
    else h = (r - g) / diff + 4;

    h *= 60;
    if (h < 0) h += 360;
  }

  return { h, s: s * 100, l: l * 100 };
};

/** 원래 색을 더 선명하고 어둡게 만듦 */
const toStrongColor = (hex: string, saturate = 4, darken = 22): string => {
  const hsl = hexToHsl(hex);

  // 색을 못 읽으면 원래 색 그대로 (흰색으로 튀지 않게)
  if (!hsl) return hex;

  const s = Math.min(100, hsl.s * saturate);
  const l = Math.max(0, hsl.l - darken);

  return `hsl(${Math.round(hsl.h)} ${Math.round(s)}% ${Math.round(l)}%)`;
};

/* ───────────── 카드 한 장 (이 파일 안에서만 씀) ───────────── */

interface CardProps {
  text: string;
  imageUrl?: string;
  color?: string;
  selected?: boolean;
  disabled?: boolean;
  emergency?: boolean;
  onClick?: () => void;
}

function Card({
  text,
  imageUrl,
  color,
  selected = false,
  disabled = false,
  emergency = false,
  onClick,
}: CardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={emergency ? undefined : selected}
      aria-label={emergency ? text + ' 즉시 말하기' : text}
      className={`${styles.card} ${selected ? styles.selected : ''}`}
      style={
        color
          ? ({
              // 평소 색
              '--card-color': color,
              // 골랐을 때 색 — 미리 계산해서 넘김
              '--card-active': toStrongColor(color),
              '--card-active-border': toStrongColor(color, 4, 30),
            } as React.CSSProperties)
          : undefined
      }
    >
      <span className={styles.imgBox}>
        <CardPicture label={text} src={imageUrl} />
      </span>
      <span className={styles.cardText}>{text}</span>
      {emergency && <span className={styles.urgent}>바로 말하기</span>}
    </button>
  );
}

/* ───────────── 화면 아래 자주 쓰는 말 버튼 ─────────────
 * layout.tsx 에서 이렇게 가져다 쓰면 됨:
 * import { SoundButton } from '../components/GridBox';
 * ------------------------------------------------------ */

export function SoundButton({
  text,
  onClick,
}: {
  text: string;
  variant?: string; // 기존 코드 호환용. 지금은 안 씀
  onClick?: () => void;
}) {
  // 오른쪽 문장 패널에 넣지 않고, 누르면 바로 소리로 읽어줌
  const handleClick = onClick ?? (() => tts.speak(text));

  return (
    <button type="button" onClick={handleClick} className={styles.bottom}>
      {text}
    </button>
  );
}

/* ───────────── 이 컴포넌트가 밖에서 받는 값 ───────────── */

interface GridBoxProps {
  /** 지금 보고 있는 카테고리. 안 넘기면 주소(/food)로 알아냄 */
  categoryName?: string;
  /** 직접 넘기고 싶을 때만. 안 넘기면 공용 보관함을 씀 */
  onSelectWord?: (word: SelectedSymbol) => void;
  selectedWords?: string[];
  isSelectionFull?: boolean;
  maxSelectCount?: number;
  /** 보호자 설정을 무시하고 격자를 직접 지정하고 싶을 때 */
  gridSize?: GridSize;
}

/* ───────────── 컴포넌트 본체 ───────────── */

export default function GridBox({
  categoryName: categoryNameProp,
  onSelectWord,
  selectedWords,
  isSelectionFull,
  maxSelectCount = MAX_COMPOSED_WORDS,
  gridSize: gridSizeProp,
}: GridBoxProps) {
  // 주소로도 카테고리를 알아낼 수 있게 함 (/food → food)
  const pathname = usePathname();

  // props 로 받은 게 있으면 그걸, 없으면 주소로 판단
  const categoryName = toCategoryKey(categoryNameProp ?? pathname ?? '');

  // 카테고리 목록(보호자 앱에서 정한 색 포함)으로 색 표를 만듦
  const categories = useCategories();
  const colorByKey = useMemo(
    () => Object.fromEntries(categories.map((item) => [item.key, item.color])),
    [categories]
  );

  const [symbols, setSymbols] = useState<SymbolCard[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<ApiErrorInfo | null>(null);
  const [reloadKey, setReloadKey] = useState(0); // "다시 시도" 누르면 +1
  const router = useRouter();
  const [gridSizeFromServer, setGridSizeFromServer] =
    useState<GridSize>(DEFAULT_GRID_SIZE);

  // layout 에서 props 를 못 받으므로 공용 보관함에서 꺼내 씀
  const shared = useWords();
  // 고른 단어의 "글자만" 모은 목록. 카드가 선택됐는지 비교할 때 씀
  const pickedWords = selectedWords ?? shared.labels;
  const selectionFull = isSelectionFull ?? shared.isFull;
  const handleSelect = onSelectWord ?? shared.toggleWord;

  const gridSize = gridSizeProp ?? gridSizeFromServer;

  /* 격자 설정 불러오기 ------------------------------------ */
  const fetchGridSetting = useCallback(async () => {
    // 저장해둔 값을 먼저 써서 화면이 깜빡이지 않게 함
    const cached = toGridSize(window.localStorage.getItem(CACHE_KEY));
    if (cached) setGridSizeFromServer(cached);

    if (isMock('gridSetting') && !shouldUseDeviceBoard()) return;

    try {
      let source: any;

      if (shouldUseDeviceBoard()) {
        // 기기 연결했으면 보드에 격자 크기가 같이 옴 ('GRID_3X3')
        source = await boardService.getBoard();
      } else {
        // ONBOARDING.GRID 는 PATCH(저장) 전용이라 GET 하면 안 됨.
        // 읽기는 onboarding-summary 에서 함. gridSize 는 'GRID_3X3' 처럼 옴.
        const userId = storage.getAacUserId();
        if (!userId || !Number.isSafeInteger(userId) || userId < 1) return;
        const stillPaired = currentPairing();
        const res = await apiClient.get(
          API_ENDPOINTS.ONBOARDING.SUMMARY(userId)
        );
        // axios { data } → 서버 { success, data } → 내용
        source = (res as any)?.data?.data ?? (res as any)?.data ?? {};
        if (!stillPaired()) return;
        tts.configure(source);
      }

      const next =
        toGridSize(source?.gridSize) ??
        toGridSize(source?.grid_size) ??
        toGridSize(source?.size);

      if (next) {
        setGridSizeFromServer(next);
        window.localStorage.setItem(CACHE_KEY, String(next));
      }
    } catch (error) {
      // 실패해도 캐시값으로 계속 동작
      console.warn('격자 설정 불러오기 실패:', error);
    }
  }, []);

  // 보호자가 바꾼 값을 따라감
  useEffect(() => {
    void fetchGridSetting();

    const timer = window.setInterval(fetchGridSetting, POLL_MS);

    const handleVisible = () => {
      if (document.visibilityState === 'visible') void fetchGridSetting();
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== CACHE_KEY) return;
      const next = toGridSize(event.newValue);
      if (next) setGridSizeFromServer(next);
    };

    document.addEventListener('visibilitychange', handleVisible);
    window.addEventListener('focus', fetchGridSetting);
    window.addEventListener('storage', handleStorage);

    // 화면이 사라질 때 등록한 것들을 치움
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisible);
      window.removeEventListener('focus', fetchGridSetting);
      window.removeEventListener('storage', handleStorage);
    };
  }, [fetchGridSetting]);

  /* 상징 목록 불러오기 ------------------------------------ */
  useEffect(() => {
    let cancelled = false;

    const fetchSymbols = async () => {
      try {
        setIsLoading(true);
        setLoadError(null);

        // 기기 연결했으면 보드의 카드, 아니면 /symbols
        // (목/실제는 symbolService 안에서 골라짐 — lib/mockSwitch.ts)
        const list = shouldUseDeviceBoard()
          ? (toSymbolItems(
              await boardService.getBoard({ force: reloadKey > 0 })
            ) as unknown as SymbolCard[])
          : await symbolService.getSymbols();

        if (!cancelled) setSymbols(Array.isArray(list) ? list : []);
      } catch (error) {
        // 예전처럼 목데이터로 몰래 바꾸지 않음 → 연결이 안 된 걸 바로 알 수 있게
        // (console.error 는 Next 오류 창을 띄워서 warn 으로 둠)
        console.warn('상징 불러오기 실패:', error);
        if (!cancelled) {
          setSymbols([]);
          setLoadError(toApiError(error));
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    void fetchSymbols();

    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  /* 화면에 그릴 목록 계산 --------------------------------- */
  const symbolList = useMemo(() => {
    const active = symbols.filter((item: any) => item?.active !== false);

    // 즐겨찾기 화면: 보호자가 즐겨찾기한 카드 (보드 카드에 favorite 값이 있음)
    if (categoryName === 'favorite') {
      return active.filter((item: any) => item?.favorite === true);
    }

    const filtered = active.filter(
      (item: any) => toCategoryKey(getCategoryName(item)) === categoryName
    );

    // 백엔드(목데이터 포함)에는 추천 카테고리가 없어서, 추천 화면에서만 전체를 보여줌.
    // (다른 카테고리에서 전체를 보여주면 엉뚱한 카드가 섞여 나옴)
    if (filtered.length > 0) return filtered;
    return categoryName === 'recommend' ? active : [];
  }, [symbols, categoryName]);

  /* 화면 그리기 ------------------------------------------- */

  if (isLoading) {
    return <p className={styles.empty}>불러오는 중...</p>;
  }

  if (loadError) {
    return (
      <div className={styles.empty} role="alert">
        <p>{loadError.message}</p>

        {loadError.kind === 'auth' ? (
          // 401/403: 다시 시도해도 똑같으니 연결 화면으로 보냄
          <button type="button" onClick={() => router.push('/')}>
            보호자와 연결하러 가기
          </button>
        ) : (
          <button type="button" onClick={() => setReloadKey((key) => key + 1)}>
            다시 시도
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={styles.wrap}
      style={{ '--cols': gridSize } as React.CSSProperties}
    >
      {selectionFull && (
        <p className={styles.notice} role="status">
          <span aria-hidden="true">⚠️</span>
          상징은 최대 {maxSelectCount}개까지 선택할 수 있어요
        </p>
      )}

      {symbolList.length === 0 ? (
        <p className={styles.empty}>이 카테고리에는 아직 카드가 없어요</p>
      ) : (
        // 카드가 많으면 페이지를 넘기지 않고 이 안에서 아래로 스크롤됨
        <div className={styles.grid}>
          {symbolList.map((item: any, index: number) => {
            const wordText = getWordText(item);
            const color = getColor(item, colorByKey);
            const isSelected = pickedWords.includes(wordText);
            const emergency = item.emergency === true || item.isEmergency === true;
            const spoken = item.ttsText?.trim() || wordText;

            return (
              <Card
                key={item.id ?? item.symbolId ?? `${wordText}-${index}`}
                text={wordText}
                imageUrl={getImageUrl(item)}
                color={color}
                selected={isSelected}
                emergency={emergency}
                disabled={!emergency && selectionFull && !isSelected}
                onClick={() => {
                  // 긴급어는 세 칸이 모두 차도 기존 문장을 바꾸지 않고 바로 읽습니다.
                  if (emergency) {
                    const stillPaired = currentPairing();
                    tts.speak(spoken, undefined, () => {
                      if (!stillPaired() || !shouldUseDeviceBoard() || !item.id || isMock('usageLog')) return;
                      void boardService.logCardUsage(item.id, spoken).catch(() => {});
                    });
                    return;
                  }
                  handleSelect({
                    id: item.id ?? item.symbolId,
                    label: wordText,
                    ttsText: spoken,
                    color,
                    imageUrl: getImageUrl(item),
                  });
                }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
