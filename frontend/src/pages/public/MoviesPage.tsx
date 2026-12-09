import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/axios';
import { MovieCard } from '../../components/movies/MovieCard';
import { MovieCardSkeleton } from '../../components/ui/Skeleton';
import { DEFAULT_LANDING_DATA } from '../../constants/defaultLandingData';
import { Movie } from '../../types';
import { Search, SlidersHorizontal, X } from 'lucide-react';

type StatusFilter = 'ALL' | 'NOW_SHOWING' | 'COMING_SOON';
type SortOption = 'DEFAULT' | 'DURATION_DESC' | 'TITLE_ASC';

export const MoviesPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlSearch = searchParams.get('search') || '';
  const initialStatus = searchParams.get('status');
  const initialGenre = searchParams.get('genre') || 'ALL';
  const initialSort = searchParams.get('sort');

  const [movies, setMovies] = useState<Movie[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(urlSearch);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    initialStatus === 'NOW_SHOWING' || initialStatus === 'COMING_SOON'
      ? initialStatus
      : 'ALL',
  );
  const [genreFilter, setGenreFilter] = useState<string>(initialGenre);
  const [sortBy, setSortBy] = useState<SortOption>(
    initialSort === 'DURATION_DESC' || initialSort === 'TITLE_ASC'
      ? initialSort
      : 'DEFAULT',
  );

  useEffect(() => {
    const q = searchParams.get('search') || '';
    const st = searchParams.get('status');
    const gr = searchParams.get('genre') || 'ALL';
    const sr = searchParams.get('sort');
    setSearchInput(q);
    setStatusFilter(
      st === 'NOW_SHOWING' || st === 'COMING_SOON' ? st : 'ALL',
    );
    setGenreFilter(gr);
    setSortBy(
      sr === 'DURATION_DESC' || sr === 'TITLE_ASC' ? sr : 'DEFAULT',
    );
  }, [searchParams]);

  useEffect(() => {
    setLoading(true);
    const query = new URLSearchParams();
    if (urlSearch) query.append('search', urlSearch);

    api
      .get<any, Movie[]>(`/movies?${query.toString()}`)
      .then((res) => {
        if (Array.isArray(res) && res.length > 0) {
          setMovies(res);
        } else if (!urlSearch) {
          setMovies([
            ...DEFAULT_LANDING_DATA.nowShowing,
            ...DEFAULT_LANDING_DATA.comingSoon,
          ]);
        } else {
          setMovies([]);
        }
      })
      .catch(() => {
        const combined = [
          ...DEFAULT_LANDING_DATA.nowShowing,
          ...DEFAULT_LANDING_DATA.comingSoon,
        ];
        if (urlSearch) {
          const lower = urlSearch.toLowerCase();
          setMovies(
            combined.filter(
              (m) =>
                m.title.toLowerCase().includes(lower) ||
                m.director?.toLowerCase().includes(lower) ||
                m.cast?.toLowerCase().includes(lower),
            ),
          );
        } else {
          setMovies(combined);
        }
      })
      .finally(() => setLoading(false));
  }, [urlSearch]);

  const updateFilterParams = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, val]) => {
      if (!val || val === 'ALL' || val === 'DEFAULT') {
        next.delete(key);
      } else {
        next.set(key, val);
      }
    });
    setSearchParams(next, { replace: true });
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateFilterParams({ search: searchInput.trim() || null });
  };

  const handleStatusChange = (st: StatusFilter) => {
    setStatusFilter(st);
    updateFilterParams({ status: st });
  };

  const handleGenreChange = (genre: string) => {
    setGenreFilter(genre);
    updateFilterParams({ genre });
  };

  const handleSortChange = (sort: SortOption) => {
    setSortBy(sort);
    updateFilterParams({ sort });
  };

  const clearAllFilters = () => {
    setSearchInput('');
    setStatusFilter('ALL');
    setGenreFilter('ALL');
    setSortBy('DEFAULT');
    setSearchParams({}, { replace: true });
  };

  const genres = useMemo(() => {
    const map = new Map<string, string>();
    movies.forEach((m) => {
      m.genres?.forEach((g) => map.set(g.genre.slug, g.genre.name));
    });
    return Array.from(map.entries());
  }, [movies]);

  const displayedMovies = useMemo(() => {
    let list = [...movies];

    const liveQ = searchInput.trim().toLowerCase();
    if (liveQ) {
      list = list.filter(
        (m) =>
          m.title.toLowerCase().includes(liveQ) ||
          (m.director || '').toLowerCase().includes(liveQ) ||
          (m.cast || '').toLowerCase().includes(liveQ),
      );
    }

    if (statusFilter !== 'ALL') {
      list = list.filter((m) => m.status === statusFilter);
    }

    if (genreFilter !== 'ALL') {
      list = list.filter((m) =>
        m.genres?.some((g) => g.genre.slug === genreFilter),
      );
    }

    if (sortBy === 'DURATION_DESC') {
      list.sort((a, b) => b.duration - a.duration);
    } else if (sortBy === 'TITLE_ASC') {
      list.sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    }

    return list;
  }, [movies, searchInput, statusFilter, genreFilter, sortBy]);

  const nowShowingMovies = useMemo(
    () => displayedMovies.filter((m) => m.status === 'NOW_SHOWING'),
    [displayedMovies],
  );

  const comingSoonMovies = useMemo(
    () => displayedMovies.filter((m) => m.status === 'COMING_SOON'),
    [displayedMovies],
  );

  const hasActiveFilters =
    Boolean(searchInput.trim()) ||
    statusFilter !== 'ALL' ||
    genreFilter !== 'ALL' ||
    sortBy !== 'DEFAULT';

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-8 xl:py-10 space-y-8">
      {/* NCC Section Header + Live Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="h-4 w-4 rounded-full bg-red-500 shadow-[0_0_12px_rgba(239,68,68,0.8)]" />
            <h1 className="text-xl sm:text-2xl font-extrabold uppercase text-white">
              Danh mục phim điện ảnh
            </h1>
          </div>
        </div>

        <form
          onSubmit={handleSearchSubmit}
          role="search"
          className="flex items-center gap-2 w-full lg:w-96"
        >
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8B9BB4] pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm tên phim, đạo diễn, diễn viên..."
              aria-label="Tìm kiếm phim"
              className="w-full h-10 pl-10 pr-4 rounded-full cinema-input text-xs sm:text-sm"
            />
          </div>
          <button
            type="submit"
            className="btn-ncc-primary h-10 px-5 rounded-full text-xs sm:text-sm font-semibold shrink-0 cursor-pointer"
          >
            Tìm
          </button>
        </form>
      </div>

      {/* Status Tabs + Genre Chips */}
      <div className="holo-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                { id: 'ALL', label: 'Tất cả phim' },
                { id: 'NOW_SHOWING', label: 'Phim đang chiếu' },
                { id: 'COMING_SOON', label: 'Phim sắp chiếu' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => handleStatusChange(st.id)}
                className={`h-9 px-4 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer ${statusFilter === st.id ? 'btn-ncc-primary' : 'btn-ncc-outline'
                  }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="w-4 h-4 text-[#8B9BB4]" aria-hidden="true" />
            <select
              value={sortBy}
              onChange={(e) => handleSortChange(e.target.value as SortOption)}
              aria-label="Sắp xếp phim"
              className="h-9 px-3 rounded-xl cinema-input text-xs font-semibold text-white cursor-pointer"
            >
              <option value="DEFAULT">Sắp xếp: Mới nhất</option>
              <option value="DURATION_DESC">Thời lượng: Dài nhất</option>
              <option value="TITLE_ASC">Tên phim: A → Z</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="h-9 px-3 rounded-xl border border-red-500/40 bg-red-500/15 text-red-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Đặt lại</span>
              </button>
            )}
          </div>
        </div>

        {genres.length > 0 && (
          <div className="relative z-10 flex items-center gap-2 overflow-x-auto no-scrollbar pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={() => handleGenreChange('ALL')}
              className={`shrink-0 h-9 px-3.5 rounded-full text-xs font-semibold cursor-pointer ${genreFilter === 'ALL' ? 'btn-ncc-primary' : 'btn-ncc-outline'
                }`}
            >
              Mọi thể loại
            </button>
            {genres.map(([slug, name]) => (
              <button
                key={slug}
                type="button"
                onClick={() => handleGenreChange(slug)}
                className={`shrink-0 h-9 px-3.5 rounded-full text-xs font-semibold cursor-pointer ${genreFilter === slug ? 'btn-ncc-primary' : 'btn-ncc-outline'
                  }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Movie Grid (5 cols on 2XL / 4 cols on XL like NCC) */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-5 lg:gap-6">
          {Array.from({ length: 10 }).map((_, i) => (
            <MovieCardSkeleton key={i} />
          ))}
        </div>
      ) : nowShowingMovies.length === 0 && comingSoonMovies.length === 0 ? (
        <div className="rounded-2xl border border-gray-700 bg-[#141923] p-12 text-center space-y-4">
          <p className="font-bold text-base text-white">
            Không tìm thấy bộ phim phù hợp
          </p>
          <button
            type="button"
            onClick={clearAllFilters}
            className="btn-ncc-primary h-10 px-6 rounded-full text-xs font-semibold cursor-pointer"
          >
            Hiển thị tất cả phim
          </button>
        </div>
      ) : (
        <div className="space-y-10">
          {nowShowingMovies.length > 0 && (
            <section aria-label="Phim đang chiếu" className="space-y-5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-3.5 w-3.5 sm:h-4 sm:w-4 rounded-full bg-[#FF385C] shadow-[0_0_14px_#FF385C]"
                />
                <h2 className="text-lg sm:text-2xl font-black uppercase tracking-tight text-white">
                  Phim đang chiếu
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/10 font-mono text-xs font-bold text-[#8B9BB4]">
                  {nowShowingMovies.length}
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-6">
                {nowShowingMovies.map((m, idx) => (
                  <MovieCard
                    key={m.id}
                    movie={m}
                    revealIndex={idx}
                    badgeType={idx < 2 ? 'HOT' : null}
                  />
                ))}
              </div>
            </section>
          )}

          {nowShowingMovies.length > 0 && comingSoonMovies.length > 0 && (
            <div aria-hidden="true" className="laser-line" />
          )}

          {comingSoonMovies.length > 0 && (
            <section aria-label="Phim sắp chiếu" className="space-y-5">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-3.5 w-3.5 sm:h-4 sm:w-4 rounded-full bg-amber-400 shadow-[0_0_14px_rgba(251,191,36,0.85)]"
                />
                <h2 className="text-lg sm:text-2xl font-black uppercase tracking-tight text-white">
                  Phim sắp chiếu
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/10 font-mono text-xs font-bold text-[#8B9BB4]">
                  {comingSoonMovies.length}
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-6">
                {comingSoonMovies.map((m, idx) => (
                  <MovieCard
                    key={m.id}
                    movie={m}
                    revealIndex={idx}
                    badgeType="SNEAKSHOW"
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
