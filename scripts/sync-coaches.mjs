#!/usr/bin/env node
/**
 * 从 Wikidata SPARQL (P286 现任主帅，无 P582 离任日期且非弃用) 同步五大联赛 + 欧冠/欧联各队现任主帅，
 * 替换 ESPN roster.coach 长期滞后的历史数据，并用 opencc-js 繁转简写入 data/snapshot.json。
 * 用法：node scripts/sync-coaches.mjs
 */
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Converter } from 'opencc-js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SNAPSHOT_PATH = join(ROOT, 'data', 'snapshot.json')
const SPARQL = 'https://query.wikidata.org/sparql'
const toSimplified = Converter({ from: 't', to: 'cn' })

// ESPN 英文队名 -> Wikidata 常见英文条目标签映射（补充自动变体）
const CLUB_ALIASES = {
  'Arsenal': ['Arsenal F.C.'],
  'Manchester City': ['Manchester City F.C.'],
  'Liverpool': ['Liverpool F.C.'],
  'Chelsea': ['Chelsea F.C.'],
  'Tottenham Hotspur': ['Tottenham Hotspur F.C.'],
  'Manchester United': ['Manchester United F.C.'],
  'Newcastle United': ['Newcastle United F.C.'],
  'Aston Villa': ['Aston Villa F.C.'],
  'Brighton & Hove Albion': ['Brighton & Hove Albion F.C.'],
  'Brentford': ['Brentford F.C.'],
  'Crystal Palace': ['Crystal Palace F.C.'],
  'Everton': ['Everton F.C.'],
  'Fulham': ['Fulham F.C.'],
  'Leeds United': ['Leeds United F.C.'],
  'Nottingham Forest': ['Nottingham Forest F.C.'],
  'Ipswich Town': ['Ipswich Town F.C.'],
  'Sunderland': ['Sunderland A.F.C.'],
  'Hull City': ['Hull City A.F.C.'],
  'Coventry City': ['Coventry City F.C.'],
  'AFC Bournemouth': ['A.F.C. Bournemouth'],
  'Real Madrid': ['Real Madrid CF', 'Real Madrid C.F.', 'Real Madrid'],
  'Barcelona': ['FC Barcelona'],
  'Atlético Madrid': ['Atlético de Madrid', 'Atlético Madrid'],
  'Real Betis': ['Real Betis', 'Real Betis Balompié'],
  'Sevilla': ['Sevilla FC'],
  'Real Sociedad': ['Real Sociedad'],
  'Villarreal': ['Villarreal CF'],
  'Athletic Club': ['Athletic Bilbao'],
  'Alavés': ['Deportivo Alavés'],
  'Racing Santander': ['Racing de Santander'],
  'Osasuna': ['CA Osasuna', 'Club Atlético Osasuna'],
  'Deportivo': ['Deportivo de La Coruña', 'RC Deportivo de La Coruña'],
  'Rayo Vallecano': ['Rayo Vallecano'],
  'Espanyol': ['RCD Espanyol', 'RCD Espanyol de Barcelona'],
  'Valencia': ['Valencia CF'],
  'Celta Vigo': ['RC Celta de Vigo', 'Celta de Vigo'],
  'Getafe': ['Getafe CF'],
  'Levante': ['Levante UD'],
  'Elche': ['Elche CF'],
  'Málaga': ['Málaga CF'],
  'Internazionale': ['Inter Milan'],
  'AC Milan': ['AC Milan', 'A.C. Milan'],
  'AS Roma': ['A.S. Roma', 'AS Roma'],
  'Lazio': ['S.S. Lazio', 'SS Lazio'],
  'Juventus': ['Juventus F.C.', 'Juventus FC'],
  'Bologna': ['Bologna F.C. 1909'],
  'Napoli': ['S.S.C. Napoli', 'SSC Napoli'],
  'Atalanta': ['Atalanta B.C.', 'Atalanta BC'],
  'Genoa': ['Genoa C.F.C.', 'Genoa CFC'],
  'Cagliari': ['Cagliari Calcio'],
  'Torino': ['Torino F.C.'],
  'Monza': ['AC Monza'],
  'Lecce': ['U.S. Lecce', 'US Lecce'],
  'Fiorentina': ['ACF Fiorentina'],
  'Venezia': ['Venezia F.C.'],
  'Sassuolo': ['U.S. Sassuolo Calcio', 'US Sassuolo Calcio'],
  'Udinese': ['Udinese Calcio'],
  'Parma': ['Parma Calcio 1913'],
  'Como': ['Como 1907'],
  'Frosinone': ['Frosinone Calcio'],
  'Bayern Munich': ['FC Bayern Munich'],
  'Borussia Dortmund': ['Borussia Dortmund'],
  'Bayer Leverkusen': ['Bayer 04 Leverkusen'],
  'SC Freiburg': ['SC Freiburg'],
  'RB Leipzig': ['RB Leipzig'],
  'Werder Bremen': ['SV Werder Bremen'],
  'Eintracht Frankfurt': ['Eintracht Frankfurt'],
  'FC Augsburg': ['FC Augsburg'],
  'Mainz': ['1. FSV Mainz 05'],
  'SV Elversberg': ['SV Elversberg'],
  'Hamburg SV': ['Hamburger SV'],
  'VfB Stuttgart': ['VfB Stuttgart'],
  'FC Cologne': ['1. FC Köln'],
  'SC Paderborn 07': ['SC Paderborn 07'],
  'TSG Hoffenheim': ['TSG 1899 Hoffenheim'],
  'Schalke 04': ['FC Schalke 04'],
  '1. FC Union Berlin': ['1. FC Union Berlin'],
  'Borussia Mönchengladbach': ['Borussia Mönchengladbach'],
  'Paris Saint-Germain': ['Paris Saint-Germain FC', 'Paris Saint-Germain F.C.'],
  'Marseille': ['Olympique de Marseille'],
  'Paris FC': ['Paris FC'],
  'Lyon': ['Olympique Lyonnais'],
  'AS Monaco': ['AS Monaco FC'],
  'Lille': ['Lille OSC'],
  'Brest': ['Stade Brestois 29'],
  'Nice': ['OGC Nice'],
  'Stade Rennais': ['Stade Rennais F.C.'],
  'Lorient': ['FC Lorient'],
  'Lens': ['RC Lens'],
  'Toulouse': ['Toulouse FC'],
  'Le Mans': ['Le Mans FC'],
  'Strasbourg': ['RC Strasbourg Alsace'],
  'AJ Auxerre': ['AJ Auxerre'],
  'Troyes': ['ES Troyes AC'],
  'Angers': ['Angers SCO'],
  'Le Havre AC': ['Le Havre AC'],
  'Sporting CP': ['Sporting CP'],
  'Club Brugge': ['Club Brugge KV'],
  'Galatasaray': ['Galatasaray S.K. (football)'],
  'Fenerbahce': ['Fenerbahçe S.K. (football)'],
  'Bodo/Glimt': ['FK Bodø/Glimt'],
  'LASK Linz': ['LASK'],
  'FC Porto': ['FC Porto'],
  'Shakhtar Donetsk': ['FC Shakhtar Donetsk'],
  'Viking FK': ['Viking FK'],
  'PSV Eindhoven': ['PSV Eindhoven'],
  'AEK Athens': ['AEK Athens F.C.'],
  'Feyenoord Rotterdam': ['Feyenoord'],
  'Sabah FK': ['Sabah FC'],
  'Slavia Prague': ['SK Slavia Prague'],
  'Slovan Bratislava': ['ŠK Slovan Bratislava'],
  'Ferencvaros': ['Ferencvárosi TC'],
  'Benfica': ['S.L. Benfica'],
  'Union St.-Gilloise': ['Royale Union Saint-Gilloise'],
  'Besiktas': ['Beşiktaş J.K.'],
  'NEC Nijmegen': ['N.E.C.'],
  'Olympiacos': ['Olympiacos F.C.'],
  'AZ Alkmaar': ['AZ Alkmaar'],
  'Anderlecht': ['R.S.C. Anderlecht'],
  'Levski Sofia': ['PFC Levski Sofia'],
  'Dinamo Zagreb': ['GNK Dinamo Zagreb'],
  'RB Salzburg': ['FC Red Bull Salzburg'],
  'Viktoria Plzen': ['FC Viktoria Plzeň'],
  'Celtic': ['Celtic F.C.'],
  'Omonia Nicosia': ['AC Omonia'],
  'NK Celje': ['NK Celje'],
  'Sparta Prague': ['AC Sparta Prague'],
  'Jagiellonia Bialystok': ['Jagiellonia Białystok'],
  'SK Sturm Graz': ['SK Sturm Graz'],
  'Lillestrom': ['Lillestrøm SK'],
  'Lech Poznan': ['Lech Poznań'],
  "Hapoel Be'er": ["Hapoel Be'er Sheva F.C."],
  'Ararat-Armenia': ['FC Ararat-Armenia'],
}

function candidatesFor(en) {
  const list = [...(CLUB_ALIASES[en] || []), en, `${en} F.C.`, `${en} FC`, `FC ${en}`]
  return [...new Set(list)]
}

const escapeSparql = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

async function queryBatch(labelList) {
  const vals = labelList.map((l) => `"${escapeSparql(l)}"@en`).join(' ')
  const q = `SELECT ?matchedLabel ?rank ?start ?coachEn ?coachZh WHERE {
  VALUES ?matchedLabel { ${vals} }
  ?club rdfs:label ?matchedLabel ;
        wdt:P641 wd:Q2736 ;
        p:P286 ?st .
  ?st ps:P286 ?coach ;
      wikibase:rank ?rank .
  FILTER(?rank != wikibase:DeprecatedRank)
  FILTER NOT EXISTS { ?st pq:P582 ?end }
  OPTIONAL { ?st pq:P580 ?start }
  OPTIONAL { ?coach rdfs:label ?coachEn . FILTER(LANG(?coachEn)="en") }
  OPTIONAL { ?coach rdfs:label ?coachZh . FILTER(LANG(?coachZh)="zh") }
}`
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${SPARQL}?format=json&query=${encodeURIComponent(q)}`, {
        headers: {
          'Accept': 'application/sparql-results+json',
          'User-Agent': 'football-match-hub/1.0 (https://sport.1007.us.ci)',
        },
        signal: AbortSignal.timeout(15000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const raw = await res.text()
      const cleaned = raw.replace(/[\u0000-\u001F]+/g, ' ')
      const json = JSON.parse(cleaned)
      return json.results?.bindings || []
    } catch (err) {
      if (i === 2) throw err
      await new Promise((r) => setTimeout(r, 800 * (i + 1)))
    }
  }
  return []
}

async function main() {
  const snap = JSON.parse(await readFile(SNAPSHOT_PATH, 'utf8'))
  const clubNames = [...new Set(snap.leagues.flatMap((l) => l.teams.map((t) => t.en)).filter(Boolean))]
  const allCandidates = [...new Set(clubNames.flatMap(candidatesFor))]
  console.log(`共 ${clubNames.length} 支球队，生成 ${allCandidates.length} 个候选标签，开始查询 Wikidata...`)

  const byLabel = new Map()
  const CHUNK = 30
  for (let i = 0; i < allCandidates.length; i += CHUNK) {
    const batch = allCandidates.slice(i, i + CHUNK)
    const rows = await queryBatch(batch)
    for (const r of rows) {
      const lbl = r.matchedLabel?.value
      const en = r.coachEn?.value
      if (!lbl || !en) continue
      const isPref = (r.rank?.value || '').endsWith('PreferredRank') ? 1 : 0
      const start = r.start?.value || ''
      const zhRaw = r.coachZh?.value || ''
      const zh = zhRaw ? toSimplified(zhRaw) : ''
      const prev = byLabel.get(lbl)
      if (!prev || isPref > prev.isPref || (isPref === prev.isPref && start > prev.start)) {
        byLabel.set(lbl, { en, zh, isPref, start })
      }
    }
    console.log(`  批次 ${Math.floor(i / CHUNK) + 1}/${Math.ceil(allCandidates.length / CHUNK)}：累计命中 ${byLabel.size} 标签`)
  }

  let matchedTeams = 0
  let totalTeams = 0
  const missed = []
  for (const l of snap.leagues) {
    for (const t of l.teams) {
      totalTeams++
      let hit = null
      for (const cand of candidatesFor(t.en)) {
        if (byLabel.has(cand)) { hit = byLabel.get(cand); break }
      }
      if (hit) {
        t.coach = hit.zh || hit.en
        t.coachEn = hit.en
        matchedTeams++
      } else {
        // 清理掉旧的滞后 ESPN 教练，宁缺毋滥
        t.coach = null
        t.coachEn = null
        missed.push(`${l.name}:${t.en}`)
      }
    }
  }

  await writeFile(SNAPSHOT_PATH, JSON.stringify(snap))
  console.log(`✓ 主帅同步完成：${matchedTeams}/${totalTeams} 支球队更新成功`)
  if (missed.length) console.log(`  未命中（已置空，不再显示旧教练）：${missed.slice(0, 20).join(', ')}${missed.length > 20 ? ` 等 ${missed.length} 支` : ''}`)
}

main().catch((e) => { console.error('✗', e); process.exit(1) })
