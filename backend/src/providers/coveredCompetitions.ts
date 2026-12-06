// ID lấy từ danh mục chính thức của từng nguồn. Hai nguồn dùng các ID độc lập.
export const coveredCompetitions = {
  l_4WFCIZ: { name: 'Premier League', country: 'Anh', type: 'league', soccerDataId: 'competition_705uv6jm8myn' },
  l_0ErfuF: { name: 'La Liga', country: 'Tây Ban Nha', type: 'league', soccerDataId: 'competition_ozwhqjc3z9ic' },
  l_1Isor4: { name: 'Bundesliga', country: 'Đức', type: 'league', soccerDataId: 'competition_897d0j7x1ypu' },
  l_0bfbkO: { name: 'UEFA Champions League (C1)', country: 'Châu Âu', type: 'cup', soccerDataId: 'competition_yqdruci11rf8' },
} satisfies Record<string, { name: string; country: string; type: 'league' | 'cup'; soccerDataId: string }>;

export function coveredCompetition(id: string) {
  return Object.hasOwn(coveredCompetitions, id) ? coveredCompetitions[id as keyof typeof coveredCompetitions] : undefined;
}
