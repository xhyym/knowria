/** 国内重要节日与农历节日公历换算表（2024–2035），用于「到节日自动换装」 */

export interface LunarHolidayDates {
  /** 春节（正月初一）MM-DD */
  springFestival: string;
  /** 端午（五月初五）MM-DD */
  dragonBoat: string;
  /** 七夕（七月初七）MM-DD */
  qixi: string;
  /** 中秋（八月十五）MM-DD */
  midAutumn: string;
  /** 重阳（九月初九）MM-DD */
  doubleNinth: string;
}

const LUNAR_TABLE: Record<number, LunarHolidayDates> = {
  2024: { springFestival: '02-10', dragonBoat: '06-10', qixi: '08-10', midAutumn: '09-17', doubleNinth: '10-11' },
  2025: { springFestival: '01-29', dragonBoat: '05-31', qixi: '08-29', midAutumn: '10-06', doubleNinth: '10-29' },
  2026: { springFestival: '02-17', dragonBoat: '06-19', qixi: '08-19', midAutumn: '09-25', doubleNinth: '10-18' },
  2027: { springFestival: '02-06', dragonBoat: '06-09', qixi: '08-08', midAutumn: '09-15', doubleNinth: '10-17' },
  2028: { springFestival: '01-26', dragonBoat: '05-28', qixi: '08-26', midAutumn: '10-03', doubleNinth: '10-26' },
  2029: { springFestival: '02-13', dragonBoat: '06-16', qixi: '08-16', midAutumn: '09-22', doubleNinth: '10-16' },
  2030: { springFestival: '02-03', dragonBoat: '06-05', qixi: '08-05', midAutumn: '09-12', doubleNinth: '10-05' },
  2031: { springFestival: '01-23', dragonBoat: '06-24', qixi: '08-23', midAutumn: '10-01', doubleNinth: '10-24' },
  2032: { springFestival: '02-11', dragonBoat: '06-12', qixi: '08-11', midAutumn: '09-19', doubleNinth: '10-12' },
  2033: { springFestival: '01-31', dragonBoat: '06-01', qixi: '08-30', midAutumn: '09-08', doubleNinth: '10-01' },
  2034: { springFestival: '02-19', dragonBoat: '06-20', qixi: '08-19', midAutumn: '09-27', doubleNinth: '10-20' },
  2035: { springFestival: '02-08', dragonBoat: '06-10', qixi: '08-08', midAutumn: '09-16', doubleNinth: '10-09' },
};

export function offsetMonthDay(monthDay: string, offsetDays: number): { yearOffset: number; monthDay: string } {
  const [m, d] = monthDay.split('-').map(Number);
  const dt = new Date(Date.UTC(2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  const y = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return { yearOffset: y - 2026, monthDay: `${mm}-${dd}` };
}

function toOrdinal(year: number, monthDay: string): number {
  const [m, d] = monthDay.split('-').map(Number);
  return year * 1000 + (m || 1) * 40 + (d || 1);
}

/** 计算 MM-DD 在某一年内的公历起止区间（处理跨年如 12-31 ~ 01-02） */
interface DateWindow {
  festivalKey: string;
  presetId: string;
  name: string;
  startMd: string;
  endMd: string;
  /** 用于界面展示的日期说明（如「农历正月初一」「5月1日–5日」） */
  dateLabel: string;
  isWestern?: boolean;
  priority: number;
}

export function getFestivalWindowsForYear(year: number): DateWindow[] {
  // 若年份超出表范围，取最近年份近似
  const tableYear = LUNAR_TABLE[year] ? year : (year < 2024 ? 2024 : 2035);
  const lunar = LUNAR_TABLE[tableYear]!;
  const lanternMd = offsetMonthDay(lunar.springFestival, 14).monthDay;
  const springEveMd = offsetMonthDay(lunar.springFestival, -1).monthDay;

  return [
    { festivalKey: 'new-year', presetId: 'preset-new-year', name: '元旦跨年', startMd: '12-31', endMd: '01-02', dateLabel: '12月31日–1月2日', priority: 20 },
    { festivalKey: 'spring-festival', presetId: 'preset-spring-new-year', name: '春节', startMd: springEveMd, endMd: offsetMonthDay(lunar.springFestival, 6).monthDay, dateLabel: `农历除夕至初七（公历约 ${lunar.springFestival.replace('-', '/')} 起）`, priority: 100 },
    { festivalKey: 'lantern-festival', presetId: 'preset-lantern-festival', name: '元宵节', startMd: lanternMd, endMd: lanternMd, dateLabel: `农历正月十五（公历 ${lanternMd.replace('-', '/')}）`, priority: 95 },
    { festivalKey: 'qingming', presetId: 'preset-qingming', name: '清明节', startMd: '04-04', endMd: '04-06', dateLabel: '4月4日–6日', priority: 50 },
    { festivalKey: 'labor-day', presetId: 'preset-labor-day', name: '劳动节', startMd: '05-01', endMd: '05-05', dateLabel: '5月1日–5日', priority: 50 },
    { festivalKey: 'dragon-boat', presetId: 'preset-dragon-boat', name: '端午节', startMd: lunar.dragonBoat, endMd: lunar.dragonBoat, dateLabel: `农历五月初五（公历 ${lunar.dragonBoat.replace('-', '/')}）`, priority: 70 },
    { festivalKey: 'qixi', presetId: 'preset-qixi', name: '七夕节', startMd: lunar.qixi, endMd: lunar.qixi, dateLabel: `农历七月初七（公历 ${lunar.qixi.replace('-', '/')}）`, priority: 60 },
    { festivalKey: 'halloween', presetId: 'preset-halloween', name: '万圣夜', startMd: '10-30', endMd: '11-01', dateLabel: '10月30日–11月1日', isWestern: true, priority: 30 },
    { festivalKey: 'mid-autumn', presetId: 'preset-mid-autumn', name: '中秋节', startMd: offsetMonthDay(lunar.midAutumn, -1).monthDay, endMd: offsetMonthDay(lunar.midAutumn, 1).monthDay, dateLabel: `农历八月十五（公历 ${lunar.midAutumn.replace('-', '/')}）`, priority: 90 },
    { festivalKey: 'national-day', presetId: 'preset-national-day', name: '国庆节', startMd: '10-01', endMd: '10-07', dateLabel: '10月1日–7日', priority: 80 },
    { festivalKey: 'double-ninth', presetId: 'preset-double-ninth', name: '重阳节', startMd: lunar.doubleNinth, endMd: lunar.doubleNinth, dateLabel: `农历九月初九（公历 ${lunar.doubleNinth.replace('-', '/')}）`, priority: 45 },
    { festivalKey: 'christmas', presetId: 'preset-christmas-snow', name: '圣诞节', startMd: '12-23', endMd: '12-26', dateLabel: '12月23日–26日', isWestern: true, priority: 60 },
  ];
}

export interface ActiveFestivalMatch {
  presetId: string;
  festivalKey: string;
  name: string;
}

/** 获取某个日期当天命中的自动节日主题（非节日返回 null） */
export function getActiveFestivalForDate(date: Date = new Date(), includeWestern = true): ActiveFestivalMatch | null {
  const year = date.getFullYear();
  const md = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  // 同时检查今年和去年开始的跨年窗口
  const windows = [
    ...getFestivalWindowsForYear(year).map(w => ({ ...w, anchorYear: year })),
    ...getFestivalWindowsForYear(year - 1).map(w => ({ ...w, anchorYear: year - 1 })),
  ];
  const hits = windows.filter(w => {
    if (!includeWestern && w.isWestern) return false;
    if (w.startMd <= w.endMd) {
      return md >= w.startMd && md <= w.endMd;
    }
    return md >= w.startMd || md <= w.endMd;
  });
  if (hits.length === 0) return null;
  hits.sort((a, b) => b.priority - a.priority);
  const top = hits[0]!;
  return { presetId: top.presetId, festivalKey: top.festivalKey, name: top.name };
}

export interface NextFestivalInfo {
  name: string;
  presetId: string;
  dateLabel: string;
  daysUntil: number;
  startDateText: string;
}

/** 获取距离当前时间最近的下一个自动排期节日 */
export function getNextFestivalForDate(date: Date = new Date(), includeWestern = true): NextFestivalInfo {
  const year = date.getFullYear();
  const candidates: Array<{ name: string; presetId: string; startMd: string; dateLabel: string; startOrdinal: number }> = [];
  for (const y of [year, year + 1]) {
    for (const w of getFestivalWindowsForYear(y)) {
      if (!includeWestern && w.isWestern) continue;
      candidates.push({
        name: w.name,
        presetId: w.presetId,
        startMd: w.startMd,
        dateLabel: w.dateLabel,
        startOrdinal: toOrdinal(y, w.startMd),
      });
    }
  }
  candidates.sort((a, b) => a.startOrdinal - b.startOrdinal);
  // 近似天数差（用真实日期差算更准）
  const baseMs = new Date(year, date.getMonth(), date.getDate()).getTime();
  for (const c of candidates) {
    const [m, d] = c.startMd.split('-').map(Number);
    let cy = Math.floor(c.startOrdinal / 1000);
    const startDate = new Date(cy, (m || 1) - 1, d || 1);
    if (startDate.getTime() < baseMs) continue;
    const days = Math.round((startDate.getTime() - baseMs) / 86_400_000);
    return {
      name: c.name,
      presetId: c.presetId,
      dateLabel: c.dateLabel,
      daysUntil: days,
      startDateText: `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}`,
    };
  }
  const first = candidates[0]!;
  return { name: first.name, presetId: first.presetId, dateLabel: first.dateLabel, daysUntil: 365, startDateText: first.startMd };
}
