import { create } from 'zustand';
import { Seat, Showtime } from '../types';
import { toast } from './uiStore';

const DRAFT_STORAGE_KEY = 'cinecore_booking_draft_v1';
const MAX_SEATS_PER_ORDER = 8;

interface BookingDraftPayload {
  showtimeId: number;
  selectedSeats: Seat[];
  concessionQty: Record<number, number>;
  usePoints: number;
}

interface BookingState {
  showtime: Showtime | null;
  selectedSeats: Seat[];
  totalPrice: number;
  concessionQty: Record<number, number>;
  usePoints: number;
  isCustomerDraft: boolean;
  setShowtime: (showtime: Showtime | null) => void;
  syncCustomerShowtime: (showtime: Showtime, freshSeats?: Seat[]) => void;
  toggleSeat: (seat: Seat) => void;
  toggleSeatGroup: (seatsGroup: Seat[]) => void;
  setSelectedSeats: (seats: Seat[]) => void;
  setConcessionQty: (itemId: number, qty: number) => void;
  clearConcessions: () => void;
  setUsePoints: (points: number) => void;
  clearSelection: () => void;
}

export const getSeatSurcharge = (seatType: Seat['seatType']): number => {
  if (seatType === 'VIP') return 15000;
  if (seatType === 'COUPLE') return 30000;
  return 0;
};

export const calcSeatsTotal = (showtime: Showtime | null, seats: Seat[]): number => {
  const base = showtime ? Number(showtime.price) : 0;
  return seats.reduce(
    (sum, s) => sum + (s.computedPrice ?? base + getSeatSurcharge(s.seatType)),
    0,
  );
};

function readDraft(): BookingDraftPayload | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BookingDraftPayload;
    if (!parsed || typeof parsed.showtimeId !== 'number') return null;
    return {
      showtimeId: parsed.showtimeId,
      selectedSeats: Array.isArray(parsed.selectedSeats) ? parsed.selectedSeats : [],
      concessionQty:
        parsed.concessionQty && typeof parsed.concessionQty === 'object'
          ? parsed.concessionQty
          : {},
      usePoints: typeof parsed.usePoints === 'number' && parsed.usePoints > 0 ? parsed.usePoints : 0,
    };
  } catch {
    return null;
  }
}

function writeDraft(payload: BookingDraftPayload) {
  try {
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

function removeDraft() {
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function persistDraftIfCustomer(
  isCustomerDraft: boolean,
  showtime: Showtime | null,
  selectedSeats: Seat[],
  concessionQty: Record<number, number>,
  usePoints: number,
) {
  if (!isCustomerDraft || !showtime) return;
  writeDraft({
    showtimeId: showtime.id,
    selectedSeats,
    concessionQty,
    usePoints,
  });
}

function showMaxSeatToast() {
  toast.warning(
    `Giới hạn tối đa ${MAX_SEATS_PER_ORDER} ghế`,
    `Mỗi giao dịch đặt vé chỉ hỗ trợ chọn tối đa ${MAX_SEATS_PER_ORDER} ghế cùng lúc.`,
  );
}

export const useBookingStore = create<BookingState>((set) => ({
  showtime: null,
  selectedSeats: [],
  totalPrice: 0,
  concessionQty: {},
  usePoints: 0,
  isCustomerDraft: false,

  setShowtime: (showtime) =>
    set({
      showtime,
      selectedSeats: [],
      totalPrice: 0,
      concessionQty: {},
      usePoints: 0,
      isCustomerDraft: false,
    }),

  syncCustomerShowtime: (showtime, freshSeats) =>
    set((state) => {
      let nextSeats: Seat[] = [];
      let nextConcessions: Record<number, number> = {};
      let nextPoints = 0;

      if (state.isCustomerDraft && state.showtime?.id === showtime.id) {
        nextSeats = state.selectedSeats;
        nextConcessions = state.concessionQty;
        nextPoints = state.usePoints;
      } else {
        const draft = readDraft();
        if (draft && draft.showtimeId === showtime.id) {
          nextSeats = draft.selectedSeats;
          nextConcessions = draft.concessionQty;
          nextPoints = draft.usePoints;
        }
      }

      if (freshSeats && freshSeats.length > 0 && nextSeats.length > 0) {
        const freshMap = new Map(freshSeats.map((s) => [s.id, s]));
        nextSeats = nextSeats
          .map((sel) => freshMap.get(sel.id))
          .filter(
            (s): s is Seat =>
              Boolean(s) && (s.status === 'AVAILABLE' || s.status === 'MY_PENDING'),
          );
      }

      const nextTotal = calcSeatsTotal(showtime, nextSeats);
      persistDraftIfCustomer(true, showtime, nextSeats, nextConcessions, nextPoints);

      return {
        showtime,
        selectedSeats: nextSeats,
        totalPrice: nextTotal,
        concessionQty: nextConcessions,
        usePoints: nextPoints,
        isCustomerDraft: true,
      };
    }),

  toggleSeat: (seat) =>
    set((state) => {
      const isSelected = state.selectedSeats.some((s) => s.id === seat.id);
      let updated: Seat[];
      if (isSelected) {
        updated = state.selectedSeats.filter((s) => s.id !== seat.id);
      } else {
        if (state.selectedSeats.length >= MAX_SEATS_PER_ORDER) {
          showMaxSeatToast();
          return state;
        }
        updated = [...state.selectedSeats, seat];
      }

      const total = calcSeatsTotal(state.showtime, updated);
      persistDraftIfCustomer(
        state.isCustomerDraft,
        state.showtime,
        updated,
        state.concessionQty,
        state.usePoints,
      );
      return { selectedSeats: updated, totalPrice: total };
    }),

  toggleSeatGroup: (seatsGroup) =>
    set((state) => {
      if (seatsGroup.length === 0) return state;
      const groupIds = new Set(seatsGroup.map((s) => s.id));
      const allSelected = seatsGroup.every((s) =>
        state.selectedSeats.some((sel) => sel.id === s.id),
      );

      let updated: Seat[];
      if (allSelected) {
        updated = state.selectedSeats.filter((s) => !groupIds.has(s.id));
      } else {
        const toAdd = seatsGroup.filter(
          (s) => !state.selectedSeats.some((sel) => sel.id === s.id),
        );
        if (state.selectedSeats.length + toAdd.length > MAX_SEATS_PER_ORDER) {
          showMaxSeatToast();
          return state;
        }
        updated = [...state.selectedSeats, ...toAdd];
      }

      const total = calcSeatsTotal(state.showtime, updated);
      persistDraftIfCustomer(
        state.isCustomerDraft,
        state.showtime,
        updated,
        state.concessionQty,
        state.usePoints,
      );
      return { selectedSeats: updated, totalPrice: total };
    }),

  setSelectedSeats: (seats) =>
    set((state) => {
      const capped = seats.slice(0, MAX_SEATS_PER_ORDER);
      const total = calcSeatsTotal(state.showtime, capped);
      persistDraftIfCustomer(
        state.isCustomerDraft,
        state.showtime,
        capped,
        state.concessionQty,
        state.usePoints,
      );
      return { selectedSeats: capped, totalPrice: total };
    }),

  setConcessionQty: (itemId, qty) =>
    set((state) => {
      const clamped = Math.max(0, Math.min(10, Math.floor(qty)));
      const next = { ...state.concessionQty };
      if (clamped <= 0) {
        delete next[itemId];
      } else {
        next[itemId] = clamped;
      }
      persistDraftIfCustomer(
        state.isCustomerDraft,
        state.showtime,
        state.selectedSeats,
        next,
        state.usePoints,
      );
      return { concessionQty: next };
    }),

  clearConcessions: () =>
    set((state) => {
      persistDraftIfCustomer(
        state.isCustomerDraft,
        state.showtime,
        state.selectedSeats,
        {},
        state.usePoints,
      );
      return { concessionQty: {} };
    }),

  setUsePoints: (points) =>
    set((state) => {
      const safePoints = Math.max(0, Math.floor(points || 0));
      persistDraftIfCustomer(
        state.isCustomerDraft,
        state.showtime,
        state.selectedSeats,
        state.concessionQty,
        safePoints,
      );
      return { usePoints: safePoints };
    }),

  clearSelection: () =>
    set((state) => {
      if (state.isCustomerDraft) {
        removeDraft();
      }
      return {
        selectedSeats: [],
        totalPrice: 0,
        concessionQty: {},
        usePoints: 0,
      };
    }),
}));
