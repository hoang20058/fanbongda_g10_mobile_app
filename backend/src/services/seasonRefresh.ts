import { cache } from '../cache.js';
import { queryOne } from '../db/pool.js';
import { getProvider } from '../providers/index.js';
import { replaceSeasonLeaders, replaceStandings } from '../sync/fixtureSync.js';
import { log } from '../util/log.js';

export type SeasonTarget = { competitionId: string; year: number; seasonId: number; current: boolean };
type Section = 'standings' | 'leaders';
const inFlight = new Map<string, Promise<void>>();

/** Worker và request HTTP dùng chung lượt cập nhật của một giải, mùa và loại dữ liệu. */
export async function refreshSeason(section: Section, target: SeasonTarget, options: { live?: boolean; wait?: boolean } = {}) {
  const provider = getProvider();
  if (provider.name === 'replay' || (section === 'leaders' && !provider.getSeasonLeaders)) return;
  const key = `season-refresh:${section}:${target.seasonId}`;
  const retryKey = `${key}:${options.live ? 'live' : 'normal'}`;
  const table = section === 'standings' ? 'standings' : 'bsd_season_leaders';
  const saved = await queryOne<{ updated_at: Date | null; categories: number }>(
    `SELECT max(updated_at) AS updated_at, ${section === 'leaders' ? 'count(DISTINCT category)::int' : 'count(*)::int'} AS categories
     FROM ${table} WHERE season_id = $1`, [target.seasonId],
  );
  const hasData = !!saved?.updated_at;
  const complete = hasData && (section === 'standings' || saved.categories >= 2);
  const maxAge = options.live ? 60 : target.current ? 1800 : 86_400;
  if (complete && Date.now() - saved.updated_at!.getTime() < maxAge * 1000) return;
  let task = inFlight.get(key);
  if (!task && !(await cache.getJson(retryKey))) {
    task = inFlight.get(key);
    if (!task) {
      task = (async () => {
        try {
          if (section === 'standings') {
            const rows = await provider.getStandings(target.competitionId, target.year);
            if (rows?.length) await replaceStandings(provider.name, target.seasonId, rows);
          } else {
            const rows = await provider.getSeasonLeaders?.(target.competitionId, target.year);
            if (rows?.length) await replaceSeasonLeaders(provider.name, target.seasonId, rows);
          }
        } catch (error) {
          log.warn('season-refresh', `Chưa cập nhật được ${section} mùa ${target.year}`, (error as Error).message);
        } finally {
          // Chờ trước khi hỏi lại nguồn trong trường hợp chưa có dữ liệu hoặc gặp lỗi.
          await cache.setJson(retryKey, true, options.live ? 60 : 120);
          inFlight.delete(key);
        }
      })();
      inFlight.set(key, task);
    }
  }
  if (!task) return;
  if (options.wait) await task;
  else if (!hasData || options.live) {
    const waitMs = hasData ? 3500 : 7000;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([task, new Promise<void>((resolve) => { timeout = setTimeout(resolve, waitMs); })]);
    if (timeout) clearTimeout(timeout);
  }
}
