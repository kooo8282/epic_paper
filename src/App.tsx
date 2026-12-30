import React, { useState, useCallback, useMemo } from 'react';
import { Search, Download, Trash2, FileText, CheckCircle2, XCircle, Loader2, AlertCircle, Filter, Calendar } from 'lucide-react';

export type SearchSourceType = 'Both' | 'Funding' | 'Author' | 'Manual';

export interface Publication {
  id: string; // Scopus EID or ID
  scopusId: string;
  title: string;
  authors: string;
  date: string;
  journal: string;
  doi: string;
  issns?: string[];
  searchSource: SearchSourceType;
  matchedFundingNumbers: string[];
  matchedAuthorIds: string[];
  matchedManualDois: string[];
  publicationYear?: number;
  status: 'success' | 'error' | 'not_found';
  errorMsg?: string;
  flaggedForReview?: boolean;
}

export interface SearchTaskResult {
  condition: string;
  type: 'funding' | 'author' | 'doi';
  success: boolean;
  totalFound: number;
  retrievedCount: number;
  incomplete: boolean;
  error?: string;
}

// DOI normalizer: removes https://doi.org/, http://dx.doi.org/, converts to lowercase, trims whitespace
export function normalizeDoi(rawDoi?: string): string {
  if (!rawDoi) return '';
  let doi = rawDoi.trim().toLowerCase();
  doi = doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  doi = doi.replace(/^\/+/, '');
  return doi.trim();
}

// Scopus ID normalizer
export function normalizeScopusId(rawId?: string): string {
  if (!rawId) return '';
  let id = rawId.trim();
  if (id.startsWith('SCOPUS_ID:')) {
    id = id.substring('SCOPUS_ID:'.length).trim();
  }
  return id;
}

// Title normalizer: lowercases, strips special characters, spaces
export function normalizeTitle(rawTitle?: string): string {
  if (!rawTitle) return '';
  return rawTitle
    .toLowerCase()
    .replace(/<[^>]+>/g, '') // remove HTML tags
    .replace(/&[a-z0-9#]+;/gi, '') // remove HTML entities
    .replace(/[^a-z0-9가-힣]/g, '')
    .trim();
}

// Clean HTML formatting & entity codes in text
export function cleanText(str?: string): string {
  if (!str) return '';
  const noTags = str.replace(/<\/?[^>]+(>|$)/g, '');
  try {
    const doc = new DOMParser().parseFromString(noTags, 'text/html');
    return doc.documentElement.textContent || noTags;
  } catch {
    return noTags;
  }
}

// Extract 4-digit publication year
export function extractYear(dateStr?: string): number | undefined {
  if (!dateStr) return undefined;
  const match = dateStr.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? parseInt(match[1], 10) : undefined;
}

// Target co-researchers (공동연구원) with flexible hyphen/space/order name matching
const CO_RESEARCHERS: {
  name: string;
  koreanName: string;
  tokenPatterns: RegExp[];
  surnamePattern: RegExp;
  givenPattern: RegExp;
  adjacentPatterns?: [RegExp, RegExp][];
}[] = [
  {
    name: 'Kyung Chun Kim',
    koreanName: '김경천',
    tokenPatterns: [
      /\bkyung[\s-]*chun[\s-]+kim\b/,
      /\bkim[\s-]+kyung[\s-]*chun\b/,
      /\bk\.?[\s-]+chun[\s-]+kim\b/,
      /\bchun[\s-]+kim[\s-]+k\.?\b/,
    ],
    surnamePattern: /^kim$/,
    givenPattern: /^kyung[\s-]*chun$/,
    adjacentPatterns: [[/^chun[\s-]+kim$/, /^k\.?$/]],
  },
  {
    name: 'Eunseop Yeom',
    koreanName: '염은섭',
    tokenPatterns: [/\beun[\s-]*seop[\s-]+yeom\b/, /\byeom[\s-]+eun[\s-]*seop\b/],
    surnamePattern: /^yeom$/,
    givenPattern: /^eun[\s-]*seop$/,
  },
  {
    name: 'Cheolhyeon Kwon',
    koreanName: '권철현',
    tokenPatterns: [/\bcheol[\s-]*hyeon[\s-]+kwon\b/, /\bkwon[\s-]+cheol[\s-]*hyeon\b/],
    surnamePattern: /^kwon$/,
    givenPattern: /^cheol[\s-]*hyeon$/,
  },
  {
    name: 'Yoojeong Noh',
    koreanName: '노유정',
    tokenPatterns: [/\byoo[\s-]*jeong[\s-]+noh\b/, /\bnoh[\s-]+yoo[\s-]*jeong\b/],
    surnamePattern: /^noh$/,
    givenPattern: /^yoo[\s-]*jeong$/,
  },
  {
    name: 'Chung-Hwan Jeon',
    koreanName: '전충환',
    tokenPatterns: [/\bchung[\s-]*hwan[\s-]+jeon\b/, /\bjeon[\s-]+chung[\s-]*hwan\b/],
    surnamePattern: /^jeon$/,
    givenPattern: /^chung[\s-]*hwan$/,
  },
  {
    name: 'Sechul Oh',
    koreanName: '오세철',
    tokenPatterns: [/\bse[\s-]*chul[\s-]+oh\b/, /\boh[\s-]+se[\s-]*chul\b/],
    surnamePattern: /^oh$/,
    givenPattern: /^se[\s-]*chul$/,
  },
  {
    name: 'Ji Hwan Jeong',
    koreanName: '정지환',
    tokenPatterns: [/\bji[\s-]*hwan[\s-]+jeong\b/, /\bjeong[\s-]+ji[\s-]*hwan\b/],
    surnamePattern: /^jeong$/,
    givenPattern: /^ji[\s-]*hwan$/,
  },
  {
    name: 'Oi Lun Li',
    koreanName: '리오이룬',
    tokenPatterns: [
      /\boi[\s-]*lun[\s-]+(?:[a-z.]+[\s-]+)?li\b/,
      /\bli[\s-]+(?:[a-z.]+[\s-]+)?oi[\s-]*lun\b/,
    ],
    surnamePattern: /^li$/,
    givenPattern: /^(?:[a-z.]+[\s-]+)?oi[\s-]*lun(?:[\s-]+[a-z.]+)?$/,
  },
  {
    name: 'Seungho Kim',
    koreanName: '김승호',
    tokenPatterns: [/\bseung[\s-]*ho[\s-]+kim\b/, /\bkim[\s-]+seung[\s-]*ho\b/],
    surnamePattern: /^kim$/,
    givenPattern: /^seung[\s-]*ho$/,
  },
  {
    name: 'Jaeseon Lee',
    koreanName: '이재선',
    tokenPatterns: [/\bjae[\s-]*seon[\s-]+lee\b/, /\blee[\s-]+jae[\s-]*seon\b/],
    surnamePattern: /^lee$/,
    givenPattern: /^jae[\s-]*seon$/,
  },
  {
    name: 'Wonsub Chung',
    koreanName: '정원섭',
    tokenPatterns: [/\bwon[\s-]*sub[\s-]+chung\b/, /\bchung[\s-]+won[\s-]*sub\b/],
    surnamePattern: /^chung$/,
    givenPattern: /^won[\s-]*sub$/,
  },
];

function matchCoResearchers(authors?: string) {
  if (!authors) return [];
  const normalized = authors.toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-');
  const tokens = normalized
    .split(/[;,]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  return CO_RESEARCHERS.filter(({ tokenPatterns, surnamePattern, givenPattern, adjacentPatterns }) => {
    // Match within a single author entry (e.g. "Kyung Chun Kim", "Kyung-Chun Kim", "Kim Kyung Chun")
    if (tokens.some((token) => tokenPatterns.some((regex) => regex.test(token)))) {
      return true;
    }
    // Match "Surname, Given" or custom adjacent comma-separated tokens (e.g. "Chun Kim, K")
    for (let i = 0; i < tokens.length - 1; i++) {
      if (surnamePattern.test(tokens[i]) && givenPattern.test(tokens[i + 1])) {
        return true;
      }
      if (adjacentPatterns?.some(([first, second]) => first.test(tokens[i]) && second.test(tokens[i + 1]))) {
        return true;
      }
    }
    return false;
  });
}

export function findMatchingCoResearchers(authors?: string): string[] {
  return matchCoResearchers(authors).map(({ name }) => name);
}

export function findMatchingCoResearchersKorean(authors?: string): string[] {
  return matchCoResearchers(authors).map(({ koreanName }) => koreanName);
}

// In-memory cache for search responses during session
// Key: query + count + start + view
const apiResponseCache = new Map<string, any>();

// Concurrency pool runner
async function runWithConcurrency<T>(
  tasks: (() => Promise<T>)[],
  concurrencyLimit = 3
): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = new Array(tasks.length);
  let currentIndex = 0;

  async function worker() {
    while (currentIndex < tasks.length) {
      const idx = currentIndex++;
      try {
        const val = await tasks[idx]();
        results[idx] = { status: 'fulfilled', value: val };
      } catch (err: any) {
        results[idx] = { status: 'rejected', reason: err };
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrencyLimit, tasks.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

// In-memory cache for full author lists (by normalized DOI or title|year)
const fullAuthorsCache = new Map<string, string>();

function extractOpenAlexAuthors(authorships?: any[]): string {
  if (!Array.isArray(authorships) || authorships.length === 0) return '';
  return authorships
    .map((a: any) => cleanText(a?.raw_author_name || a?.author?.display_name || '').trim())
    .filter(Boolean)
    .join(', ');
}

// Enrich publications with full author lists via OpenAlex (Scopus STANDARD view only returns first author)
async function enrichAllAuthors(
  pubs: Publication[],
  onUpdate: (updated: Publication[]) => void,
  onStatus?: (status: string) => void
): Promise<Publication[]> {
  if (pubs.length === 0) return pubs;

  // 1. Collect DOIs eligible for batch OpenAlex lookup (no comma/pipe in DOI)
  const batchDois: string[] = [];
  const specialDois: string[] = [];
  const seenBatch = new Set<string>();
  const seenSpecial = new Set<string>();

  for (const pub of pubs) {
    if (!pub.doi) continue;
    const cacheKey = `doi:${pub.doi}`;
    if (fullAuthorsCache.has(cacheKey)) continue;
    if (pub.doi.includes(',') || pub.doi.includes('|')) {
      if (!seenSpecial.has(pub.doi)) {
        seenSpecial.add(pub.doi);
        specialDois.push(pub.doi);
      }
    } else if (!seenBatch.has(pub.doi)) {
      seenBatch.add(pub.doi);
      batchDois.push(pub.doi);
    }
  }

  const applyCachedAuthors = (list: Publication[]): Publication[] =>
    list.map((pub) => {
      if (pub.doi) {
        const cached = fullAuthorsCache.get(`doi:${pub.doi}`);
        if (cached) return { ...pub, authors: cached };
      }
      const trimmedTitle = (pub.title || '').trim();
      if (!trimmedTitle || trimmedTitle.toLowerCase() === 'untitled document') {
        return pub;
      }
      const normTitle = normalizeTitle(trimmedTitle);
      if (normTitle.length >= 8) {
        const cachedByTitle = fullAuthorsCache.get(`title:${normTitle}|${pub.publicationYear || ''}`);
        if (cachedByTitle) return { ...pub, authors: cachedByTitle };
      }
      return pub;
    });

  // 2. Batch fetch by DOI (up to 45 DOIs per request)
  const CHUNK_SIZE = 45;
  const chunks: string[][] = [];
  for (let i = 0; i < batchDois.length; i += CHUNK_SIZE) {
    chunks.push(batchDois.slice(i, i + CHUNK_SIZE));
  }

  if (chunks.length > 0) {
    if (onStatus) onStatus(`전체 저자 정보 조회 중... (DOI 배치 ${chunks.length}건)`);
    const batchTasks = chunks.map((chunk) => async () => {
      const filterVal = chunk.map((d) => `https://doi.org/${d}`).join('|');
      const url = `https://api.openalex.org/works?filter=doi:${encodeURIComponent(filterVal)}&per-page=50&select=doi,authorships`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return;
        const json: any = await res.json();
        for (const work of json?.results || []) {
          const normDoi = normalizeDoi(work?.doi);
          const authors = extractOpenAlexAuthors(work?.authorships);
          if (normDoi && authors) {
            fullAuthorsCache.set(`doi:${normDoi}`, authors);
          }
        }
      } catch {
        // Non-fatal: keep Scopus dc:creator fallback
      } finally {
        clearTimeout(timeoutId);
        await new Promise((r) => setTimeout(r, 120));
      }
    });

    await runWithConcurrency(batchTasks, 2);
    onUpdate(applyCachedAuthors(pubs));
  }

  // 3. Handle special DOIs individually if any
  if (specialDois.length > 0) {
    const specialTasks = specialDois.map((doi) => async () => {
      const url = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}?select=doi,authorships`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return;
        const work: any = await res.json();
        const authors = extractOpenAlexAuthors(work?.authorships);
        if (authors) {
          fullAuthorsCache.set(`doi:${doi}`, authors);
        }
      } catch {
        // Non-fatal
      } finally {
        clearTimeout(timeoutId);
      }
    });
    await runWithConcurrency(specialTasks, 2);
  }

  // 4. For papers still missing full authors (no DOI or not matched by DOI), try exact title + year match
  const remaining = pubs.filter((pub) => {
    if (!normalizeScopusId(pub.scopusId)) return false;
    if (pub.doi && fullAuthorsCache.has(`doi:${pub.doi}`)) return false;
    const trimmedTitle = (pub.title || '').trim();
    if (!trimmedTitle || trimmedTitle.toLowerCase() === 'untitled document') return false;
    const normTitle = normalizeTitle(trimmedTitle);
    if (normTitle.length < 8) return false;
    const titleKey = `title:${normTitle}|${pub.publicationYear || ''}`;
    return !fullAuthorsCache.has(titleKey);
  });

  if (remaining.length > 0) {
    if (onStatus) onStatus(`DOI 미매칭 논문 저자 정보 조회 중... (${remaining.length}건)`);
    const titleTasks = remaining.map((pub) => async () => {
      const normTitle = normalizeTitle(pub.title);
      const titleKey = `title:${normTitle}|${pub.publicationYear || ''}`;
      const cleanQuery = pub.title.replace(/[,:|]/g, ' ').trim();
      const yearFilter = pub.publicationYear ? `&filter=publication_year:${pub.publicationYear}` : '';
      const url = `https://api.openalex.org/works?search=${encodeURIComponent(cleanQuery)}${yearFilter}&per-page=3&select=title,publication_year,authorships`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return;
        const json: any = await res.json();
        for (const work of json?.results || []) {
          if (normalizeTitle(work?.title) === normTitle) {
            const authors = extractOpenAlexAuthors(work?.authorships);
            if (authors) {
              fullAuthorsCache.set(titleKey, authors);
              if (pub.doi) fullAuthorsCache.set(`doi:${pub.doi}`, authors);
            }
            break;
          }
        }
      } catch {
        // Non-fatal
      } finally {
        clearTimeout(timeoutId);
        await new Promise((r) => setTimeout(r, 120));
      }
    });

    await runWithConcurrency(titleTasks, 2);
  }

  const finalList = applyCachedAuthors(pubs);
  onUpdate(finalList);
  return finalList;
}

// Session-level tracking of COMPLETE view support for Scopus API key (default false for developer keys)
let globalCompleteViewSupported = false;

// Fetch single Scopus page through /api/scopus with rate limit handling, backoff, and caching
async function fetchScopusPage(
  query: string,
  start: number,
  count = 25,
  useCompleteView = false,
  maxRetries = 3
): Promise<{ data: any; usedCompleteView: boolean }> {
  let attempt = 0;
  let currentUseComplete = useCompleteView && globalCompleteViewSupported;

  const cacheKey = `${query}|${start}|${count}|${currentUseComplete ? 'C' : 'S'}`;
  if (apiResponseCache.has(cacheKey)) {
    return { data: apiResponseCache.get(cacheKey), usedCompleteView: currentUseComplete };
  }

  while (attempt <= maxRetries) {
    const params = new URLSearchParams({
      query,
      count: String(count),
      start: String(start),
      view: currentUseComplete ? 'COMPLETE' : 'STANDARD',
    });

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 18000);

      const response = await fetch(`/api/scopus?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      // Handle view=COMPLETE fallback on 401/400/403/500 if complete view is rejected or unauthorized
      if (!response.ok && currentUseComplete && (response.status === 401 || response.status === 400 || response.status === 403 || response.status === 500)) {
        currentUseComplete = false;
        globalCompleteViewSupported = false;
        continue;
      }

      // Handle Rate Limiting (429) & Transient 5xx
      if (response.status === 429 || (response.status >= 500 && response.status <= 504)) {
        if (attempt >= maxRetries) {
          const rawErr = await response.text().catch(() => '');
          let detail = rawErr;
          try {
            const parsed = JSON.parse(rawErr);
            if (parsed.error === 'System Error Occurred' || parsed.error?.includes('System Error')) {
              detail = 'Elsevier Scopus 서버 일시적 장애 (System Error Occurred) - 잠시 후 다시 시도해 주세요.';
            } else if (parsed.error) {
              detail = parsed.error;
            }
          } catch {
            // rawErr
          }
          throw new Error(`Scopus API 오류 (${response.status}): ${detail}`);
        }

        // Check Retry-After header
        const retryAfterHeader = response.headers.get('Retry-After');
        let delayMs = 1200 * Math.pow(2, attempt); // 1.2s, 2.4s, 4.8s
        if (retryAfterHeader) {
          const parsedSeconds = parseInt(retryAfterHeader, 10);
          if (!isNaN(parsedSeconds) && parsedSeconds > 0 && parsedSeconds <= 15) {
            delayMs = parsedSeconds * 1000;
          }
        }

        attempt++;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }

      if (!response.ok) {
        let errorDetail = response.statusText;
        try {
          const errJson: any = await response.json();
          const rawErr =
            typeof errJson?.error === 'string'
              ? errJson.error
              : errJson?.error?.message ||
                errJson?.['service-error']?.status?.statusText ||
                JSON.stringify(errJson);
          errorDetail = rawErr;
          if (errorDetail === 'System Error Occurred') {
            errorDetail = 'Elsevier Scopus 서버 일시적 장애 (System Error Occurred) - 잠시 후 다시 시도해 주세요.';
          }
        } catch {
          // ignore json parse error
        }
        throw new Error(`Scopus API 오류 (${response.status}): ${errorDetail}`);
      }

      const data = await response.json();
      apiResponseCache.set(cacheKey, data);
      return { data, usedCompleteView: currentUseComplete };
    } catch (err: any) {
      if (err.name === 'AbortError') {
        if (attempt < maxRetries) {
          attempt++;
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        throw new Error('Request timed out while connecting to Scopus API.');
      }
      if (attempt < maxRetries && err.message?.includes('network')) {
        attempt++;
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
        continue;
      }
      throw err;
    }
  }

  throw new Error('Maximum retry attempts exceeded while calling Scopus API.');
}

// Fetch all results for a single query, respecting Scopus 5,000 pagination window limit
// If total exceeds 5,000, mark incomplete or partition by year
async function fetchAllResultsForQuery(
  baseQuery: string,
  onProgress?: (fetched: number, total: number) => void
): Promise<{ entries: any[]; totalResults: number; incomplete: boolean; error?: string }> {
  let allEntries: any[] = [];
  let start = 0;
  const count = 25;
  let totalResults = 0;
  let useCompleteView = false;
  let isFirst = true;
  let incomplete = false;

  const MAX_SCOPUS_WINDOW = 5000;

  while (start < MAX_SCOPUS_WINDOW) {
    const { data, usedCompleteView } = await fetchScopusPage(baseQuery, start, count, useCompleteView);
    useCompleteView = usedCompleteView;

    if (isFirst) {
      totalResults = parseInt(data['search-results']?.['opensearch:totalResults'] || '0', 10);
      isFirst = false;
    }

    const rawEntries = data['search-results']?.entry || [];
    const entries = rawEntries.filter((e: any) => e && !e.error);
    if (entries.length === 0) break;

    allEntries = allEntries.concat(entries);
    start += count;

    if (onProgress) {
      onProgress(allEntries.length, totalResults);
    }

    if (start >= totalResults) break;

    // Small polite pause to prevent flooding
    await new Promise((r) => setTimeout(r, 120));
  }

  if (totalResults > MAX_SCOPUS_WINDOW && allEntries.length < totalResults) {
    incomplete = true;
  }

  return {
    entries: allEntries,
    totalResults,
    incomplete,
  };
}

// Fallback lookup via OpenAlex when a manually added DOI is not found in Scopus
async function fetchOpenAlexEntryByDoi(doi: string): Promise<any | null> {
  const url = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const work: any = await res.json();
    const normDoi = normalizeDoi(work?.doi) || doi;
    const authors = extractOpenAlexAuthors(work?.authorships);
    if (normDoi && authors) {
      fullAuthorsCache.set(`doi:${normDoi}`, authors);
    }
    return {
      'dc:identifier': '',
      'prism:doi': normDoi,
      'dc:title': work?.title || '',
      'prism:coverDate': work?.publication_date || (work?.publication_year ? String(work.publication_year) : ''),
      'prism:publicationName': work?.primary_location?.source?.display_name || '',
      'dc:creator': authors,
      'prism:issn': work?.primary_location?.source?.issn_l || '',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

// Convert Scopus entry object to intermediate publication data
function parseScopusEntry(entry: any, conditionValue: string, conditionType: 'funding' | 'author' | 'doi') {
  const scopusId = normalizeScopusId(entry['dc:identifier'] || entry['eid'] || '');
  const doi = normalizeDoi(entry['prism:doi'] || (conditionType === 'doi' ? conditionValue : ''));
  const title = cleanText(entry['dc:title'] || 'Untitled Document');
  const date = entry['prism:coverDate'] || '';
  const journal = cleanText(entry['prism:publicationName'] || '');
  const publicationYear = extractYear(date);

  // Author string extraction
  let authors = '';
  if (entry.author && Array.isArray(entry.author)) {
    authors = entry.author
      .map((a: any) => `${a.given_name || a['given-name'] || ''} ${a.surname || ''}`.trim() || a.authname || '')
      .filter(Boolean)
      .join(', ');
  } else if (entry['dc:creator']) {
    authors = cleanText(entry['dc:creator']);
  }

  const issns: string[] = [entry['prism:issn'], entry['prism:eIssn']].filter(Boolean);

  return {
    scopusId,
    doi,
    title,
    authors,
    date,
    journal,
    publicationYear,
    issns,
    matchedFunding: conditionType === 'funding' ? [conditionValue] : [],
    matchedAuthor: conditionType === 'author' ? [conditionValue] : [],
    matchedManualDoi: conditionType === 'doi' ? [conditionValue] : [],
  };
}

export default function App() {
  // Input states
  const [fundingNumber, setFundingNumber] = useState(() => localStorage.getItem('savedFundingNumber') || '');
  const [authorId, setAuthorId] = useState(() => localStorage.getItem('savedAuthorId') || '');
  const [excludedScopusIds, setExcludedScopusIds] = useState(() => localStorage.getItem('savedExcludedScopusIds') || '');
  const [manualDois, setManualDois] = useState(() => localStorage.getItem('savedManualDois') || '');
  const [startMonth, setStartMonth] = useState('');
  const [endMonth, setEndMonth] = useState('');

  // Search state
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [activeTaskName, setActiveTaskName] = useState('');
  const [searchTasks, setSearchTasks] = useState<SearchTaskResult[]>([]);
  const [hasIncompleteResults, setHasIncompleteResults] = useState(false);

  // Publications state
  const [publications, setPublications] = useState<Publication[]>([]);

  // Filter state
  const [sourceFilter, setSourceFilter] = useState<'All' | 'Both' | 'Funding' | 'Author' | 'Excluded'>('All');

  // Normalized set of excluded Scopus IDs
  const excludedIdSet = useMemo(() => {
    return new Set(
      excludedScopusIds
        .split(/[\n,;\s]+/)
        .map((id) => normalizeScopusId(id))
        .filter(Boolean)
    );
  }, [excludedScopusIds]);

  // Normalized list of manually added DOIs
  const manualDoiList = useMemo(() => {
    return Array.from(
      new Set(
        manualDois
          .split(/[\n,;\s]+/)
          .map((d) => normalizeDoi(d))
          .filter(Boolean)
      )
    );
  }, [manualDois]);

  // Determine exclusion reasons (missing Scopus ID, Untitled Document, or manually excluded Scopus ID)
  const getExclusionReasons = useCallback(
    (pub: Publication): string[] => {
      const reasons: string[] = [];
      const normScopusId = normalizeScopusId(pub.scopusId);
      const normId = normalizeScopusId(pub.id);
      const isManuallyAddedDoi = (pub.matchedManualDois?.length || 0) > 0;
      if (!normScopusId && !isManuallyAddedDoi) {
        reasons.push('Scopus ID 없음');
      }
      const trimmedTitle = (pub.title || '').trim();
      if (!trimmedTitle || trimmedTitle.toLowerCase() === 'untitled document') {
        reasons.push('제목 없음');
      }
      if ((normScopusId && excludedIdSet.has(normScopusId)) || (normId && excludedIdSet.has(normId))) {
        reasons.push('수동 제외');
      }
      return reasons;
    },
    [excludedIdSet]
  );

  // Split publications into active results and excluded items
  const { activePublications, excludedPublications } = useMemo(() => {
    const active: Publication[] = [];
    const excluded: Publication[] = [];
    for (const pub of publications) {
      if (getExclusionReasons(pub).length > 0) {
        excluded.push(pub);
      } else {
        active.push(pub);
      }
    }
    return { activePublications: active, excludedPublications: excluded };
  }, [publications, getExclusionReasons]);

  const excludedCount = excludedPublications.length;

  // Summary counts
  const summaryCounts = useMemo(() => {
    let both = 0;
    let fundingOnly = 0;
    let authorOnly = 0;

    for (const pub of activePublications) {
      if (pub.searchSource === 'Both') both++;
      else if (pub.searchSource === 'Funding') fundingOnly++;
      else if (pub.searchSource === 'Author') authorOnly++;
    }

    return {
      total: activePublications.length,
      both,
      fundingOnly,
      authorOnly,
      excluded: excludedPublications.length,
    };
  }, [activePublications, excludedPublications.length]);

  // Filtered publications for table view
  const filteredPublications = useMemo(() => {
    if (sourceFilter === 'Excluded') return excludedPublications;
    if (sourceFilter === 'All') return activePublications;
    return activePublications.filter((p) => p.searchSource === sourceFilter);
  }, [activePublications, excludedPublications, sourceFilter]);

  // Perform search across all unique funding numbers, author IDs, and manual DOIs
  const executeSearch = async () => {
    // 1. Normalize and deduplicate search inputs
    const fNums: string[] = Array.from(
      new Set(
        fundingNumber
          .split(/[\n,;]+/)
          .map((n) => n.trim())
          .filter(Boolean)
      )
    );
    const aIds: string[] = Array.from(
      new Set(
        authorId
          .split(/[\n,;]+/)
          .map((n) => n.trim())
          .filter(Boolean)
      )
    );
    const mDois: string[] = manualDoiList;

    if (fNums.length === 0 && aIds.length === 0 && mDois.length === 0) return;

    localStorage.setItem('savedFundingNumber', fundingNumber.trim());
    localStorage.setItem('savedAuthorId', authorId.trim());
    localStorage.setItem('savedManualDois', manualDois.trim());

    setIsProcessing(true);
    setPublications([]);
    setSearchTasks([]);
    setHasIncompleteResults(false);

    // List of independent query tasks
    interface QuerySpec {
      id: string;
      value: string;
      type: 'funding' | 'author' | 'doi';
      queryString: string;
    }

    const querySpecs: QuerySpec[] = [];

    // Date range clause (Scopus year-level pre-filter for funding & author; exact month filter applied to all results below)
    let dateClause = '';
    if (startMonth.trim() || endMonth.trim()) {
      const sYear = startMonth ? startMonth.split('-')[0] : '1950';
      const eYear = endMonth ? endMonth.split('-')[0] : '2050';
      dateClause = ` AND PUBYEAR > ${parseInt(sYear, 10) - 1} AND PUBYEAR < ${parseInt(eYear, 10) + 1}`;
    }

    for (const fn of fNums) {
      querySpecs.push({
        id: `FUND-NO:${fn}`,
        value: fn,
        type: 'funding',
        queryString: `FUND-NO("${fn}")${dateClause}`,
      });
    }

    for (const aid of aIds) {
      querySpecs.push({
        id: `AU-ID:${aid}`,
        value: aid,
        type: 'author',
        queryString: `AU-ID(${aid})${dateClause}`,
      });
    }

    for (const doi of mDois) {
      querySpecs.push({
        id: `DOI:${doi}`,
        value: doi,
        type: 'doi',
        queryString: `DOI("${doi}")`,
      });
    }

    setProgress({ completed: 0, total: querySpecs.length });

    // Indexed map for fast O(1) deduplication & incremental merge
    const pubKeyToId = new Map<string, string>(); // indexed by doi, scopusId, and normTitle+year
    const mergedPubs = new Map<string, Publication>();

    const taskResults: SearchTaskResult[] = [];
    let completedCount = 0;
    let anyIncomplete = false;

    // Helper to merge a newly retrieved entry into mergedPubs
    const mergeEntry = (rawEntry: any, conditionValue: string, conditionType: 'funding' | 'author' | 'doi') => {
      const parsed = parseScopusEntry(rawEntry, conditionValue, conditionType);
      const cleanDoi = parsed.doi;
      const cleanScopusId = parsed.scopusId;
      const cleanNormTitle = normalizeTitle(parsed.title);
      const year = parsed.publicationYear;

      // 1. Resolve matching record key
      let matchedPrimaryId: string | undefined;

      if (cleanDoi && pubKeyToId.has(`doi:${cleanDoi}`)) {
        matchedPrimaryId = pubKeyToId.get(`doi:${cleanDoi}`);
      } else if (cleanScopusId && pubKeyToId.has(`scopus:${cleanScopusId}`)) {
        matchedPrimaryId = pubKeyToId.get(`scopus:${cleanScopusId}`);
      } else if (cleanNormTitle.length >= 8 && year && pubKeyToId.has(`title:${cleanNormTitle}|${year}`)) {
        matchedPrimaryId = pubKeyToId.get(`title:${cleanNormTitle}|${year}`);
      }

      if (matchedPrimaryId && mergedPubs.has(matchedPrimaryId)) {
        // Merge into existing record
        const existing = mergedPubs.get(matchedPrimaryId)!;

        // Merge sources & matched search conditions
        const fundingSet = new Set([...existing.matchedFundingNumbers, ...parsed.matchedFunding]);
        const authorSet = new Set([...existing.matchedAuthorIds, ...parsed.matchedAuthor]);
        const manualDoiSet = new Set([...(existing.matchedManualDois || []), ...parsed.matchedManualDoi]);

        const hasFunding = fundingSet.size > 0;
        const hasAuthor = authorSet.size > 0;
        const newSource: SearchSourceType =
          hasFunding && hasAuthor ? 'Both' : hasFunding ? 'Funding' : hasAuthor ? 'Author' : 'Manual';

        // Keep most complete metadata (never overwrite valid info with empty/unknown)
        const bestScopusId = cleanScopusId && !existing.scopusId ? cleanScopusId : existing.scopusId;
        const bestTitle =
          parsed.title && parsed.title !== 'Untitled Document' && (!existing.title || existing.title === 'Untitled Document')
            ? parsed.title
            : existing.title;
        const bestAuthors =
          parsed.authors && parsed.authors.length > (existing.authors?.length || 0) ? parsed.authors : existing.authors;
        const bestJournal = parsed.journal && !existing.journal ? parsed.journal : existing.journal;
        const bestDate = parsed.date && !existing.date ? parsed.date : existing.date;
        const bestDoi = cleanDoi && !existing.doi ? cleanDoi : existing.doi;
        const mergedIssns = Array.from(new Set([...(existing.issns || []), ...(parsed.issns || [])]));

        mergedPubs.set(matchedPrimaryId, {
          ...existing,
          scopusId: bestScopusId,
          title: bestTitle,
          authors: bestAuthors,
          journal: bestJournal,
          date: bestDate,
          doi: bestDoi,
          issns: mergedIssns,
          searchSource: newSource,
          matchedFundingNumbers: Array.from(fundingSet),
          matchedAuthorIds: Array.from(authorSet),
          matchedManualDois: Array.from(manualDoiSet),
        });

        // Register any new keys pointing to this record
        if (cleanDoi) pubKeyToId.set(`doi:${cleanDoi}`, matchedPrimaryId);
        if (cleanScopusId) pubKeyToId.set(`scopus:${cleanScopusId}`, matchedPrimaryId);
        if (cleanNormTitle.length >= 8 && year) pubKeyToId.set(`title:${cleanNormTitle}|${year}`, matchedPrimaryId);
      } else {
        // Create new record
        const primaryId = cleanScopusId ? `SCOPUS_ID:${cleanScopusId}` : cleanDoi ? `DOI:${cleanDoi}` : `PUB_${mergedPubs.size + 1}`;
        const initialSource: SearchSourceType =
          conditionType === 'funding' ? 'Funding' : conditionType === 'author' ? 'Author' : 'Manual';

        const newRecord: Publication = {
          id: primaryId,
          scopusId: cleanScopusId,
          title: parsed.title,
          authors: parsed.authors,
          date: parsed.date,
          journal: parsed.journal,
          doi: cleanDoi,
          issns: parsed.issns,
          searchSource: initialSource,
          matchedFundingNumbers: parsed.matchedFunding,
          matchedAuthorIds: parsed.matchedAuthor,
          matchedManualDois: parsed.matchedManualDoi,
          publicationYear: year,
          status: 'success',
        };

        mergedPubs.set(primaryId, newRecord);

        // Index the record
        if (cleanDoi) pubKeyToId.set(`doi:${cleanDoi}`, primaryId);
        if (cleanScopusId) pubKeyToId.set(`scopus:${cleanScopusId}`, primaryId);
        if (cleanNormTitle.length >= 8 && year) pubKeyToId.set(`title:${cleanNormTitle}|${year}`, primaryId);
      }
    };

    // Month range filter helper applied to all search conditions (including manually added DOIs)
    const isWithinMonthRange = (entry: any): boolean => {
      if (!startMonth && !endMonth) return true;
      const sMonthStr = startMonth || '1900-01';
      const eMonthStr = endMonth || '2999-12';
      const coverDate = (entry['prism:coverDate'] || '').trim(); // YYYY-MM-DD or YYYY
      if (!coverDate) return true;
      if (coverDate.length >= 7) {
        const entryMonth = coverDate.substring(0, 7);
        return entryMonth >= sMonthStr && entryMonth <= eMonthStr;
      }
      if (coverDate.length >= 4) {
        const entryYear = coverDate.substring(0, 4);
        return entryYear >= sMonthStr.substring(0, 4) && entryYear <= eMonthStr.substring(0, 4);
      }
      return true;
    };

    // Construct concurrency tasks
    const tasks = querySpecs.map((spec) => async () => {
      const taskLabel = spec.type === 'funding' ? 'Funding Number' : spec.type === 'author' ? 'Author ID' : 'DOI';
      setActiveTaskName(`${taskLabel}: ${spec.value}`);
      try {
        const result = await fetchAllResultsForQuery(spec.queryString);
        if (result.incomplete) anyIncomplete = true;

        let candidateEntries = result.entries;

        if (spec.type === 'doi' && candidateEntries.length === 0) {
          // If Scopus has no record for this manually added DOI, fall back to OpenAlex
          const fallbackEntry = await fetchOpenAlexEntryByDoi(spec.value);
          if (fallbackEntry) {
            candidateEntries = [fallbackEntry];
          }
        }

        // Apply startMonth / endMonth filter locally to all results (including manual DOIs)
        const filteredEntries = candidateEntries.filter(isWithinMonthRange);

        // Merge entries into central collection
        for (const entry of filteredEntries) {
          mergeEntry(entry, spec.value, spec.type);
        }

        taskResults.push({
          condition: spec.value,
          type: spec.type,
          success: true,
          totalFound: Math.max(result.totalResults, candidateEntries.length),
          retrievedCount: filteredEntries.length,
          incomplete: result.incomplete,
        });
      } catch (err: any) {
        if (spec.type === 'doi') {
          // Attempt OpenAlex fallback even if Scopus lookup failed
          const fallbackEntry = await fetchOpenAlexEntryByDoi(spec.value);
          if (fallbackEntry) {
            const matched = isWithinMonthRange(fallbackEntry);
            if (matched) {
              mergeEntry(fallbackEntry, spec.value, spec.type);
            }
            taskResults.push({
              condition: spec.value,
              type: spec.type,
              success: true,
              totalFound: 1,
              retrievedCount: matched ? 1 : 0,
              incomplete: false,
            });
            return;
          }
        }
        taskResults.push({
          condition: spec.value,
          type: spec.type,
          success: false,
          totalFound: 0,
          retrievedCount: 0,
          incomplete: false,
          error: err.message || 'Search failed',
        });
      } finally {
        completedCount++;
        setProgress({ completed: completedCount, total: querySpecs.length });
        setSearchTasks([...taskResults]);
        setPublications(Array.from(mergedPubs.values()));
      }
    });

    // Execute with conservative concurrency limit of 3
    await runWithConcurrency(tasks, 3);

    // Enrich all unique publications with full author lists
    if (mergedPubs.size > 0) {
      await enrichAllAuthors(
        Array.from(mergedPubs.values()),
        (updated) => setPublications(updated),
        (status) => setActiveTaskName(status)
      );
    }

    setHasIncompleteResults(anyIncomplete);
    setIsProcessing(false);
    setActiveTaskName('');
  };

  // CSV Export
  const exportCSV = useCallback(() => {
    if (activePublications.length === 0) return;

    // Ordered columns per requirement:
    // 1. Scopus ID
    // 2. Title
    // 3. Authors
    // 4. Publication Date
    // 5. Journal
    // 6. DOI
    // 7. Search Source
    // 8. Matched Funding Number(s)
    // 9. Matched Author ID(s)
    const headers = [
      'Scopus ID',
      'Title',
      'Authors',
      '공동연구원',
      '공동연구원(한글)',
      'Publication Date',
      'Journal',
      'DOI',
      'Search Source',
      'Matched Funding Number(s)',
      'Matched Author ID(s)',
    ];

    const escapeCsv = (val?: string | number) => {
      if (val === undefined || val === null) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const csvRows = activePublications.map((p) => [
      escapeCsv(p.scopusId || p.id),
      escapeCsv(p.title),
      escapeCsv(p.authors),
      escapeCsv(findMatchingCoResearchers(p.authors).join(', ')),
      escapeCsv(findMatchingCoResearchersKorean(p.authors).join(', ')),
      escapeCsv(p.date),
      escapeCsv(p.journal),
      escapeCsv(p.doi),
      escapeCsv(p.searchSource),
      escapeCsv(p.matchedFundingNumbers.join('; ')),
      escapeCsv(p.matchedAuthorIds.join('; ')),
    ]);

    const csvContent = [headers.map((h) => `"${h}"`).join(','), ...csvRows.map((r) => r.join(','))].join('\r\n');

    // UTF-8 BOM (\uFEFF) for Excel compatibility
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', `scopus_publications_${new Date().toISOString().slice(0, 10)}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [activePublications]);

  const clearAll = () => {
    setFundingNumber('');
    setAuthorId('');
    setExcludedScopusIds('');
    localStorage.removeItem('savedExcludedScopusIds');
    setManualDois('');
    localStorage.removeItem('savedManualDois');
    setStartMonth('');
    setEndMonth('');
    setPublications([]);
    setSearchTasks([]);
    setProgress({ completed: 0, total: 0 });
    setHasIncompleteResults(false);
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans text-slate-900 p-6 md:p-10">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-slate-900 flex items-center gap-3">
              <FileText className="w-8 h-8 text-blue-600" />
              EPIC Paper Scopus Search
            </h1>
            <p className="text-slate-500 text-sm mt-1 max-w-2xl">
              RLRC 연구 과제 사사 논문 수집 및 저자 ID 기반 누락 논문 통합 검색 도구입니다.
            </p>
          </div>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Form Panel */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 flex flex-col gap-4">
              {/* Funding Numbers */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label htmlFor="funding-input" className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                    Funding Number(s)
                  </label>
                  <span className="text-xs font-medium text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                    {fundingNumber.split(/[\n,;]+/).filter((l) => l.trim()).length}개
                  </span>
                </div>
                <textarea
                  id="funding-input"
                  value={fundingNumber}
                  onChange={(e) => setFundingNumber(e.target.value)}
                  placeholder="예: NRF-2021R1A2C1000000 (줄바꿈 또는 쉼표 구분)"
                  className="w-full resize-none h-[110px] rounded-xl border border-slate-200 p-3 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all placeholder:text-slate-400 placeholder:font-sans"
                  disabled={isProcessing}
                />
              </div>

              {/* Author IDs */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label htmlFor="author-input" className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                    Author ID(s)
                  </label>
                  <span className="text-xs font-medium text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                    {authorId.split(/[\n,;]+/).filter((l) => l.trim()).length}개
                  </span>
                </div>
                <textarea
                  id="author-input"
                  value={authorId}
                  onChange={(e) => setAuthorId(e.target.value)}
                  placeholder="예: 57209617104 (줄바꿈 또는 쉼표 구분)"
                  className="w-full resize-none h-[110px] rounded-xl border border-slate-200 p-3 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all placeholder:text-slate-400 placeholder:font-sans"
                  disabled={isProcessing}
                />
              </div>

              {/* Excluded Scopus IDs */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label htmlFor="exclude-scopus-input" className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                    제외할 Scopus ID (선택)
                  </label>
                  <span className="text-xs font-medium text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                    {excludedIdSet.size}개
                  </span>
                </div>
                <textarea
                  id="exclude-scopus-input"
                  value={excludedScopusIds}
                  onChange={(e) => {
                    setExcludedScopusIds(e.target.value);
                    localStorage.setItem('savedExcludedScopusIds', e.target.value);
                  }}
                  placeholder="예: 85218270831 (줄바꿈, 쉼표 또는 공백 구분)"
                  className="w-full resize-none h-[90px] rounded-xl border border-slate-200 p-3 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all placeholder:text-slate-400 placeholder:font-sans"
                  disabled={isProcessing}
                />
              </div>

              {/* Manual DOIs to Add */}
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label htmlFor="manual-doi-input" className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                    추가할 DOI (선택)
                  </label>
                  <span className="text-xs font-medium text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
                    {manualDoiList.length}개
                  </span>
                </div>
                <textarea
                  id="manual-doi-input"
                  value={manualDois}
                  onChange={(e) => {
                    setManualDois(e.target.value);
                    localStorage.setItem('savedManualDois', e.target.value);
                  }}
                  placeholder="예: 10.1080/19942060.2020.1826360 (줄바꿈, 쉼표 또는 공백 구분)"
                  className="w-full resize-none h-[90px] rounded-xl border border-slate-200 p-3 text-sm font-mono focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all placeholder:text-slate-400 placeholder:font-sans"
                  disabled={isProcessing}
                />
              </div>

              {/* Date Filters */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    Start Month (선택)
                  </label>
                  <input
                    type="month"
                    value={startMonth}
                    onChange={(e) => setStartMonth(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                    disabled={isProcessing}
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    End Month (선택)
                  </label>
                  <input
                    type="month"
                    value={endMonth}
                    onChange={(e) => setEndMonth(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 p-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                    disabled={isProcessing}
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="mt-2 flex gap-3">
                <button
                  onClick={executeSearch}
                  disabled={isProcessing || (!fundingNumber.trim() && !authorId.trim() && manualDoiList.length === 0)}
                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white font-medium py-3 px-4 rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-sm"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      검색 중... ({progress.completed}/{progress.total})
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" />
                      논문 검색 실행
                    </>
                  )}
                </button>
                <button
                  onClick={clearAll}
                  disabled={isProcessing || (!fundingNumber && !authorId && !excludedScopusIds && !manualDois && publications.length === 0)}
                  className="bg-slate-100 hover:bg-slate-200 text-slate-700 p-3 rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  title="모두 초기화"
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>

              {/* Progress & Active Task info */}
              {isProcessing && activeTaskName && (
                <div className="p-3 bg-blue-50 rounded-xl border border-blue-100 text-xs text-blue-700 space-y-1">
                  <div className="flex justify-between font-semibold">
                    <span>처리 중:</span>
                    <span>
                      {progress.completed} / {progress.total}
                    </span>
                  </div>
                  <div className="truncate text-blue-800">{activeTaskName}</div>
                </div>
              )}

              {/* Incomplete warning if any condition hit 5000 window limit */}
              {hasIncompleteResults && (
                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>일부 조건의 검색 결과가 5,000건을 초과하여 최대 상한까지만 수집되었습니다. 필요 시 기간(월)을 좁혀서 재검색해 주세요.</span>
                </div>
              )}

              {/* Task Results Breakdown */}
              {searchTasks.length > 0 && !isProcessing && (
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">조건별 검색 결과:</div>
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                    {searchTasks.map((t, idx) => (
                      <div
                        key={idx}
                        className={`text-xs p-2.5 rounded-lg flex flex-col gap-1 ${
                          t.success ? 'bg-slate-50 text-slate-700' : 'bg-red-50 text-red-700 border border-red-100'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="truncate pr-2">
                            <span className="font-mono font-medium">{t.condition}</span>
                            <span className="text-[10px] text-slate-400 ml-1">
                              ({t.type === 'funding' ? '과제' : t.type === 'author' ? '저자' : 'DOI'})
                            </span>
                          </div>
                          <div className="shrink-0 font-medium">
                            {t.success ? `${t.retrievedCount}건` : '실패'}
                          </div>
                        </div>
                        {!t.success && t.error && (
                          <div className="text-[11px] text-red-600 font-sans break-words bg-red-100/50 p-1.5 rounded">
                            {t.error}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Results Panel */}
          <div className="lg:col-span-8 space-y-4">
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 flex flex-col h-[750px]">
              {/* Summary Cards Header */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
                <button
                  onClick={() => setSourceFilter('All')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    sourceFilter === 'All'
                      ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="text-xs text-slate-500 font-medium">전체 고유 논문</div>
                  <div className="text-xl font-bold text-slate-900 mt-0.5">{summaryCounts.total.toLocaleString()}</div>
                </button>

                <button
                  onClick={() => setSourceFilter('Both')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    sourceFilter === 'Both'
                      ? 'border-emerald-600 bg-emerald-50/50 ring-2 ring-emerald-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="text-xs text-emerald-600 font-medium">Both (과제+저자)</div>
                  <div className="text-xl font-bold text-emerald-700 mt-0.5">{summaryCounts.both.toLocaleString()}</div>
                </button>

                <button
                  onClick={() => setSourceFilter('Funding')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    sourceFilter === 'Funding'
                      ? 'border-indigo-600 bg-indigo-50/50 ring-2 ring-indigo-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="text-xs text-indigo-600 font-medium">Funding only (과제)</div>
                  <div className="text-xl font-bold text-indigo-700 mt-0.5">{summaryCounts.fundingOnly.toLocaleString()}</div>
                </button>

                <button
                  onClick={() => setSourceFilter('Author')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    sourceFilter === 'Author'
                      ? 'border-amber-600 bg-amber-50/50 ring-2 ring-amber-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="text-xs text-amber-600 font-medium">Author only (저자)</div>
                  <div className="text-xl font-bold text-amber-700 mt-0.5">{summaryCounts.authorOnly.toLocaleString()}</div>
                </button>

                <button
                  onClick={() => setSourceFilter('Excluded')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    sourceFilter === 'Excluded'
                      ? 'border-rose-600 bg-rose-50/50 ring-2 ring-rose-500/20'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="text-xs text-rose-600 font-medium">제외됨 (확인용)</div>
                  <div className="text-xl font-bold text-rose-700 mt-0.5">{summaryCounts.excluded.toLocaleString()}</div>
                </button>
              </div>

              {/* Table Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Filter className="w-3.5 h-3.5" />
                  <span>필터:</span>
                  <span className="font-semibold text-slate-800">
                    {sourceFilter === 'All' ? '전체 보기' : sourceFilter === 'Excluded' ? '제외됨 (확인용)' : sourceFilter}
                  </span>
                  <span className="text-slate-400">({filteredPublications.length}건 표시)</span>
                  {sourceFilter === 'Excluded' ? (
                    <span className="text-rose-600 font-medium">· CSV 내보내기에는 포함되지 않음</span>
                  ) : (
                    excludedCount > 0 && (
                      <span className="text-rose-600 font-medium">· {excludedCount}건 제외됨</span>
                    )
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={exportCSV}
                    disabled={activePublications.length === 0 || isProcessing}
                    className="text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2 rounded-xl flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV 내보내기 ({activePublications.length})
                  </button>
                </div>
              </div>

              {/* Table Body */}
              <div className="flex-1 overflow-auto border border-slate-100 rounded-xl mt-3">
                {publications.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-400 space-y-3">
                    <FileText className="w-12 h-12 opacity-20" />
                    <p className="text-sm font-medium">
                      {isProcessing ? 'Scopus에서 논문을 검색하고 있습니다...' : 'Funding Number, Author ID 또는 추가할 DOI를 입력 후 검색하세요.'}
                    </p>
                  </div>
                ) : filteredPublications.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-400 space-y-2">
                    <p className="text-sm">
                      {sourceFilter === 'Excluded'
                        ? '제외된 논문이 없습니다.'
                        : activePublications.length === 0
                          ? '제외된 논문을 제외하고 표시할 논문이 없습니다.'
                          : `선택한 필터(${sourceFilter})에 해당하는 논문이 없습니다.`}
                    </p>
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200">
                      <tr>
                        <th className="p-3 font-semibold text-slate-600">출처</th>
                        <th className="p-3 font-semibold text-slate-600 whitespace-nowrap">Scopus ID</th>
                        <th className="p-3 font-semibold text-slate-600 max-w-[280px]">논문 제목</th>
                        <th className="p-3 font-semibold text-slate-600 min-w-[200px]">저자</th>
                        <th className="p-3 font-semibold text-slate-600 min-w-[140px] whitespace-nowrap">공동연구원</th>
                        <th className="p-3 font-semibold text-slate-600 min-w-[110px] whitespace-nowrap">공동연구원(한글)</th>
                        <th className="p-3 font-semibold text-slate-600 whitespace-nowrap">발행일</th>
                        <th className="p-3 font-semibold text-slate-600 max-w-[180px]">학술지</th>
                        <th className="p-3 font-semibold text-slate-600">매칭 조건</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-sans">
                      {filteredPublications.map((pub, idx) => (
                        <tr key={pub.id || idx} className="hover:bg-slate-50/80 transition-colors">
                          {/* Search Source Badge */}
                          <td className="p-3 whitespace-nowrap">
                            <div className="flex flex-col items-start gap-1">
                              {pub.searchSource === 'Both' && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Both
                                </span>
                              )}
                              {pub.searchSource === 'Funding' && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                                  Funding
                                </span>
                              )}
                              {pub.searchSource === 'Author' && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                  Author
                                </span>
                              )}
                              {pub.searchSource === 'Manual' && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-violet-50 text-violet-700 border border-violet-200">
                                  DOI
                                </span>
                              )}
                              {sourceFilter === 'Excluded' && (
                                <span className="text-[10px] font-medium text-rose-600">
                                  {getExclusionReasons(pub).join(', ')}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Scopus ID */}
                          <td className="p-3 whitespace-nowrap font-mono text-[11px] text-slate-600 select-all">
                            {pub.scopusId || <span className="text-slate-300">-</span>}
                          </td>

                          {/* Title & DOI */}
                          <td className="p-3 max-w-[280px]" title={pub.title}>
                            <div className="font-medium text-slate-900 line-clamp-2 leading-relaxed">{pub.title}</div>
                            {pub.doi && (
                              <a
                                href={`https://doi.org/${pub.doi}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] text-blue-600 hover:underline font-mono mt-0.5 inline-block truncate max-w-full"
                              >
                                {pub.doi}
                              </a>
                            )}
                          </td>

                          {/* Authors */}
                          <td className="p-3 min-w-[200px] max-w-[320px] text-slate-600 whitespace-normal break-words leading-relaxed">
                            {pub.authors || <span className="text-slate-300">-</span>}
                          </td>

                          {/* Co-researchers (공동연구원) */}
                          <td className="p-3 min-w-[140px] text-slate-800 whitespace-normal leading-relaxed">
                            {(() => {
                              const matched = findMatchingCoResearchers(pub.authors);
                              if (matched.length === 0) {
                                return <span className="text-slate-300">-</span>;
                              }
                              return (
                                <div className="flex flex-col gap-0.5 font-medium text-blue-700">
                                  {matched.map((name) => (
                                    <span key={name} className="whitespace-nowrap">
                                      {name}
                                    </span>
                                  ))}
                                </div>
                              );
                            })()}
                          </td>

                          {/* Co-researchers Korean (공동연구원(한글)) */}
                          <td className="p-3 min-w-[110px] text-slate-800 whitespace-normal leading-relaxed">
                            {(() => {
                              const matchedKr = findMatchingCoResearchersKorean(pub.authors);
                              if (matchedKr.length === 0) {
                                return <span className="text-slate-300">-</span>;
                              }
                              return (
                                <div className="flex flex-col gap-0.5 font-medium text-slate-800">
                                  {matchedKr.map((name) => (
                                    <span key={name} className="whitespace-nowrap">
                                      {name}
                                    </span>
                                  ))}
                                </div>
                              );
                            })()}
                          </td>

                          {/* Date */}
                          <td className="p-3 whitespace-nowrap text-slate-600 font-mono text-[11px]">
                            {pub.date || <span className="text-slate-300">-</span>}
                          </td>

                          {/* Journal */}
                          <td className="p-3 max-w-[180px] text-slate-600 truncate" title={pub.journal}>
                            {pub.journal || <span className="text-slate-300">-</span>}
                          </td>

                          {/* Matched Details */}
                          <td className="p-3 text-[11px]">
                            <div className="space-y-0.5">
                              {pub.matchedFundingNumbers.length > 0 && (
                                <div className="text-indigo-700 font-mono text-[10px] truncate max-w-[150px]" title={`과제: ${pub.matchedFundingNumbers.join(', ')}`}>
                                  과제: {pub.matchedFundingNumbers.join(', ')}
                                </div>
                              )}
                              {pub.matchedAuthorIds.length > 0 && (
                                <div className="text-amber-800 font-mono text-[10px] truncate max-w-[150px]" title={`저자: ${pub.matchedAuthorIds.join(', ')}`}>
                                  저자: {pub.matchedAuthorIds.join(', ')}
                                </div>
                              )}
                              {pub.matchedManualDois && pub.matchedManualDois.length > 0 && (
                                <div className="text-violet-700 font-mono text-[10px] truncate max-w-[150px]" title={`DOI: ${pub.matchedManualDois.join(', ')}`}>
                                  DOI: {pub.matchedManualDois.join(', ')}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
