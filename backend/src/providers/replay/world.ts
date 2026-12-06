import { NPlayer, NTeam } from '../types.js';

/**
 * Dữ liệu nền cho chế độ "Dữ liệu mô phỏng".
 * Tên đội, cầu thủ và sân đều là hư cấu — giao diện luôn gắn nhãn "Dữ liệu mô phỏng"
 * (mục 10 của đặc tả) để không bị hiểu nhầm là dữ liệu thật.
 */

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Rng = () => number;

export function pick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

export function poisson(rng: Rng, lambda: number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > L);
  return k - 1;
}

export interface ReplayTeam extends NTeam {
  strength: number;
  squad: (NPlayer & { lineupPos: 'G' | 'D' | 'M' | 'F' })[];
  coach: string;
}

const TEAM_DEFS = [
  { code: 'SBA', name: 'Sao Bắc FC', city: 'Hà Nội', founded: 1998, strength: 82 },
  { code: 'SHU', name: 'Liverpool', city: 'Hưng Yên', founded: 2005, strength: 74 },
  { code: 'HCA', name: 'Hải Cảng FC', city: 'Hải Phòng', founded: 1976, strength: 78 },
  { code: 'CDO', name: 'Cố Đô FC', city: 'Huế', founded: 1989, strength: 69 },
  { code: 'PBI', name: 'Phố Biển FC', city: 'Đà Nẵng', founded: 2001, strength: 80 },
  { code: 'CNG', name: 'Cao Nguyên FC', city: 'Buôn Ma Thuột', founded: 1994, strength: 71 },
  { code: 'PNA', name: 'Machester United', city: 'TP. Hồ Chí Minh', founded: 1985, strength: 77 },
  { code: 'MTA', name: 'Miền Tây FC', city: 'Cần Thơ', founded: 2010, strength: 66 },
] as const;

const SURNAMES = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý'];
const MIDDLES = ['Văn', 'Hữu', 'Đức', 'Minh', 'Quang', 'Thành', 'Công', 'Xuân', 'Tiến', 'Duy', 'Ngọc', 'Hoàng'];
const GIVENS = [
  'An', 'Bình', 'Cường', 'Dũng', 'Hải', 'Hiếu', 'Hùng', 'Khánh', 'Long', 'Mạnh', 'Nam', 'Phong', 'Phúc', 'Quân', 'Sơn',
  'Tài', 'Thắng', 'Toàn', 'Trung', 'Tuấn', 'Việt', 'Vinh', 'Kiên', 'Lâm', 'Đạt', 'Huy', 'Thịnh', 'Tú', 'Khoa', 'Lộc',
];

// 18 cầu thủ: 2 thủ môn, 6 hậu vệ, 6 tiền vệ, 4 tiền đạo. 11 người đầu là đội hình xuất phát 4-3-3.
const SQUAD_LAYOUT: { number: number; pos: 'G' | 'D' | 'M' | 'F' }[] = [
  { number: 1, pos: 'G' },
  { number: 2, pos: 'D' },
  { number: 4, pos: 'D' },
  { number: 5, pos: 'D' },
  { number: 3, pos: 'D' },
  { number: 6, pos: 'M' },
  { number: 8, pos: 'M' },
  { number: 10, pos: 'M' },
  { number: 7, pos: 'F' },
  { number: 9, pos: 'F' },
  { number: 11, pos: 'F' },
  { number: 12, pos: 'G' },
  { number: 15, pos: 'D' },
  { number: 16, pos: 'D' },
  { number: 14, pos: 'M' },
  { number: 17, pos: 'M' },
  { number: 18, pos: 'M' },
  { number: 19, pos: 'F' },
];

const POSITION_NAME = { G: 'Goalkeeper', D: 'Defender', M: 'Midfielder', F: 'Attacker' } as const;

export function buildTeams(): ReplayTeam[] {
  const rng = mulberry32(20261121);
  const used = new Set<string>();
  const uniqueName = () => {
    for (;;) {
      const n = `${pick(rng, SURNAMES)} ${pick(rng, MIDDLES)} ${pick(rng, GIVENS)}`;
      if (!used.has(n)) {
        used.add(n);
        return n;
      }
    }
  };
  return TEAM_DEFS.map((d, i) => {
    const providerId = `R-T${i + 1}`;
    return {
      providerId,
      name: d.name,
      shortName: d.code,
      country: 'Việt Nam',
      founded: d.founded,
      venueName: `Sân vận động ${d.name.replace(/ (FC|United)$/, '')}`,
      venueCity: d.city,
      logoUrl: null,
      strength: d.strength,
      coach: uniqueName(),
      squad: SQUAD_LAYOUT.map((s, j) => ({
        providerId: `${providerId}-P${j + 1}`,
        name: uniqueName(),
        position: POSITION_NAME[s.pos],
        number: s.number,
        nationality: 'Việt Nam',
        age: 19 + Math.floor(rng() * 14),
        lineupPos: s.pos,
      })),
    };
  });
}
