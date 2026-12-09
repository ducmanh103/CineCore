import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/axios';
import { DEFAULT_LANDING_DATA } from '../../constants/defaultLandingData';
import { Theater } from '../../types';
import { Skeleton } from '../../components/ui/Skeleton';
import { Building2, MapPin, Phone, Clock, Calendar, Armchair } from 'lucide-react';

export const TheatersPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedCity, setSelectedCity] = useState<string>(
    searchParams.get('city') || 'ALL',
  );
  const [theaters, setTheaters] = useState<Theater[]>(DEFAULT_LANDING_DATA.theaters);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setSelectedCity(searchParams.get('city') || 'ALL');
  }, [searchParams]);

  useEffect(() => {
    setLoading(true);
    api
      .get<any, Theater[]>('/theaters')
      .then((res) => {
        if (Array.isArray(res) && res.length > 0) {
          setTheaters(res);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const cities = useMemo(() => {
    const unique = Array.from(
      new Set(theaters.map((t) => t.city).filter(Boolean)),
    );
    return unique;
  }, [theaters]);

  const activeCity =
    selectedCity !== 'ALL' && !cities.includes(selectedCity) ? 'ALL' : selectedCity;

  const filteredTheaters = useMemo(() => {
    if (activeCity === 'ALL') return theaters;
    return theaters.filter((t) => t.city === activeCity);
  }, [theaters, activeCity]);

  const handleSelectCity = (city: string) => {
    setSelectedCity(city);
    const next = new URLSearchParams(searchParams);
    if (city === 'ALL') {
      next.delete('city');
    } else {
      next.set('city', city);
    }
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6 py-8 xl:py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FF575F]">
            <Building2 className="w-4 h-4" aria-hidden="true" />
            <span>Hệ thống cụm rạp toàn quốc</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-black text-white tracking-tight uppercase">
            Cụm Rạp Chiếu Phim CineCore
          </h1>
          <p className="text-xs sm:text-sm text-[#8B9BB4] max-w-2xl">
            Trải nghiệm phòng chiếu IMAX Laser 4K, 3D Digital và âm thanh Dolby Atmos tại các cụm rạp CineCore trên toàn quốc.
          </p>
        </div>

        <Link
          to="/showtimes"
          className="btn-ncc-primary h-10 px-5 rounded-full text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 w-full sm:w-auto shrink-0"
        >
          <Calendar className="w-4 h-4" aria-hidden="true" />
          <span>Xem lịch chiếu tổng hợp</span>
        </Link>
      </div>

      {/* City Filter Tabs */}
      <div
        role="tablist"
        aria-label="Lọc cụm rạp theo thành phố"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeCity === 'ALL'}
          onClick={() => handleSelectCity('ALL')}
          className={`shrink-0 min-h-[36px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
            activeCity === 'ALL'
              ? 'btn-ncc-primary text-white'
              : 'bg-white/[0.06] border border-white/10 text-slate-300 hover:text-white'
          }`}
        >
          Tất cả khu vực ({theaters.length})
        </button>
        {cities.map((city) => {
          const active = activeCity === city;
          return (
            <button
              key={city}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectCity(city)}
              className={`shrink-0 min-h-[36px] px-4 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'btn-ncc-primary text-white'
                  : 'bg-white/[0.06] border border-white/10 text-slate-300 hover:text-white'
              }`}
            >
              {city}
            </button>
          );
        })}
      </div>

      {/* Theaters Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-56 rounded-3xl" />
          ))}
        </div>
      ) : filteredTheaters.length === 0 ? (
        <div className="cinema-card rounded-3xl p-10 text-center space-y-3">
          <Building2 className="w-8 h-8 text-[#8B9BB4] mx-auto" aria-hidden="true" />
          <p className="text-sm text-white/80 font-semibold">
            Chưa có cụm rạp nào thuộc khu vực đã chọn.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredTheaters.map((theater) => {
            const roomCount = theater.rooms?.length || 0;
            const totalSeats = (theater.rooms || []).reduce(
              (sum, r) => sum + (r.totalSeats || 0),
              0,
            );
            const screenTypes = Array.from(
              new Set((theater.rooms || []).map((r) => r.screenType).filter(Boolean)),
            );

            return (
              <article
                key={theater.id}
                className="cinema-card rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5 border border-white/10 hover:border-white/25 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-[#FF385C]/20 border border-[#FF385C]/40 text-xs font-bold text-[#FF7A63]">
                      {theater.city}
                    </span>

                    <span className="text-xs font-medium text-emerald-300 inline-flex items-center gap-1.5">
                      <Armchair className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {roomCount > 0
                          ? `${roomCount} phòng chiếu${totalSeats > 0 ? ` • ${totalSeats} ghế` : ''}`
                          : 'Phòng chiếu tiêu chuẩn'}
                      </span>
                    </span>
                  </div>

                  <h2 className="font-display text-lg sm:text-xl font-black text-white">
                    {theater.name}
                  </h2>

                  <div className="space-y-1.5 text-xs sm:text-sm text-white/80">
                    <p className="flex items-start gap-2">
                      <MapPin
                        className="w-4 h-4 text-[#FF575F] shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{theater.address}</span>
                    </p>
                    {theater.phone && (
                      <p className="flex items-center gap-2 text-white/75">
                        <Phone
                          className="w-4 h-4 text-amber-300 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="font-mono">Hotline: {theater.phone}</span>
                      </p>
                    )}
                    <p className="flex items-center gap-2 text-[#8B9BB4]">
                      <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        Giờ mở cửa: {theater.openTime || '08:00'} – {theater.closeTime || '24:00'}
                      </span>
                    </p>
                  </div>

                  {screenTypes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {screenTypes.map((st) => (
                        <span
                          key={st}
                          className="px-2.5 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-[11px] font-semibold text-slate-300"
                        >
                          {st}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                  <Link
                    to={`/showtimes?theaterId=${theater.id}`}
                    className="btn-ncc-primary w-full sm:w-auto min-h-[40px] px-5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2"
                  >
                    <Calendar className="w-4 h-4" aria-hidden="true" />
                    <span>Xem lịch chiếu rạp này</span>
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
