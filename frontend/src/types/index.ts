export type MembershipTier = 'MEMBER' | 'U22' | 'VIP' | 'VVIP';
export type SeatType = 'STANDARD' | 'VIP' | 'COUPLE';
export type DayType = 'ALL' | 'WEEKDAY' | 'WEDNESDAY' | 'WEEKEND' | 'HOLIDAY';
export type TimeSlot = 'ALL' | 'MORNING' | 'AFTERNOON' | 'EVENING' | 'LATE_NIGHT';
export type ConcessionCategory = 'COMBO' | 'POPCORN' | 'DRINK' | 'SNACK';
export type ConcessionPickupStatus =
  | 'NONE'
  | 'PENDING'
  | 'PREPARING'
  | 'PICKED_UP'
  | 'CANCELLED';

export type RoleName = 'ADMIN' | 'THEATER_MANAGER' | 'STAFF' | 'CUSTOMER';

export interface User {
  id: number;
  username: string;
  fullName: string;
  email: string;
  phone?: string;
  role: RoleName;
  theaterId?: number | null;
  theaterName?: string | null;
  avatarUrl?: string;
  membershipTier?: MembershipTier;
  loyaltyPoints?: number;
  totalSpentYear?: number;
}

export interface Genre {
  id: number;
  name: string;
  slug: string;
}

export interface Movie {
  id: number;
  title: string;
  slug: string;
  description: string;
  duration: number;
  releaseDate: string;
  trailerUrl?: string;
  posterUrl?: string;
  bannerUrl?: string;
  ageRating: string;
  director?: string;
  cast?: string;
  status: 'NOW_SHOWING' | 'COMING_SOON' | 'ENDED';
  genres?: { genre: Genre }[];
  showtimes?: Showtime[];
}

export interface Theater {
  id: number;
  name: string;
  slug: string;
  address: string;
  city: string;
  phone?: string;
  isActive?: boolean;
  openTime?: string;
  closeTime?: string;
  rooms?: Room[];
}

export interface Room {
  id: number;
  theaterId?: number;
  name: string;
  screenType: string;
  totalSeats: number;
  status?: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
  rowsCount?: number;
  colsCount?: number;
  cleaningBufferMinutes?: number;
  theater?: Theater;
  seats?: Seat[];
}

export interface Seat {
  id: number;
  roomId: number;
  seatRow: string;
  seatNumber: number;
  seatType: SeatType;
  computedPrice?: number;
  physicalStatus?: 'ACTIVE' | 'MAINTENANCE' | 'DISABLED';
  isAisleAfter?: boolean;
  coupleGroupId?: string | null;
  heldUntil?: string | null;
  status?:
    | 'AVAILABLE'
    | 'PENDING'
    | 'MY_PENDING'
    | 'BOOKED'
    | 'SELECTED'
    | 'MAINTENANCE'
    | 'DISABLED';
}

export interface Showtime {
  id: number;
  movieId: number;
  roomId: number;
  startTime: string;
  endTime: string;
  price: number;
  effectivePrice?: number;
  status?: 'SCHEDULED' | 'CANCELLED';
  cancelReason?: string | null;
  cancelledAt?: string | null;
  movie?: Movie;
  room?: Room;
}

export interface OrderConcessionItem {
  id: number;
  itemId: number;
  itemName: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  pickupStatus: ConcessionPickupStatus;
}

export interface Ticket {
  id: number;
  orderId?: number | null;
  showtimeId: number;
  seatId: number;
  bookingCode: string;
  qrToken?: string | null;
  price: number;
  status: 'PENDING' | 'BOOKED' | 'CHECKED_IN' | 'CANCELLED' | 'EXPIRED';
  heldUntil?: string | null;
  checkedInAt?: string | null;
  seat: Seat;
  showtime: Showtime;
  order?: {
    id: number;
    status: string;
    channel: 'ONLINE' | 'POS_COUNTER';
    heldUntil?: string | null;
    ticketSubtotal?: number;
    concessionSubtotal?: number;
    pointsUsed?: number;
    pointsDiscount?: number;
    pointsEarned?: number;
    concessionPickupStatus?: ConcessionPickupStatus;
    concessionItems?: OrderConcessionItem[];
  } | null;
  createdAt: string;
}

export interface ConcessionItem {
  id: number;
  name: string;
  slug: string;
  description?: string | null;
  category: ConcessionCategory;
  imageUrl?: string | null;
  price: number;
  isActive: boolean;
  sortOrder: number;
  stockQuantity?: number;
  isAvailable?: boolean;
}

export interface PricingRuleItem {
  id: number;
  name: string;
  theaterId?: number | null;
  theater?: { id: number; name: string; city: string } | null;
  screenType?: string | null;
  seatType?: 'STANDARD' | 'VIP' | 'COUPLE' | null;
  dayType: DayType;
  timeSlot: TimeSlot;
  adjustmentType: 'FIXED_PRICE' | 'SURCHARGE';
  amount: number;
  priority: number;
  isActive: boolean;
}

export interface HolidayItem {
  id: number;
  date: string;
  name: string;
}

export interface PricingQuoteResponse {
  showtimeId: number;
  theaterId?: number;
  theaterName?: string;
  screenType: string;
  dayType: DayType;
  timeSlot: TimeSlot;
  isHoliday: boolean;
  vnDateStr: string;
  basePrice: number;
  standardUnitPrice: number;
  seatTypePrices?: {
    STANDARD: number;
    VIP: number;
    COUPLE: number;
  };
  appliedRulesSample: Array<{
    ruleId: number;
    name: string;
    adjustmentType: string;
    amount: number;
  }>;
  ticketLines: Array<{
    seatId: number;
    seatLabel: string;
    seatType: string;
    unitPrice: number;
  }>;
  ticketSubtotal: number;
  concessionLines: Array<{
    itemId: number;
    itemName: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
  }>;
  concessionSubtotal: number;
  orderSubtotal: number;
  membershipTier: MembershipTier;
  availablePoints: number;
  maxRedeemablePoints: number;
  pointsUsed: number;
  pointsDiscount: number;
  totalAmount: number;
  estimatedPointsEarned: number;
}

export interface PointTransactionItem {
  id: number;
  type: 'EARN' | 'REDEEM' | 'REFUND_REDEEM' | 'ADJUST';
  points: number;
  balanceAfter: number;
  description: string;
  createdAt: string;
}

export interface LoyaltyProfile {
  userId: number;
  username: string;
  fullName: string;
  membershipTier: MembershipTier;
  loyaltyPoints: number;
  pointsValueVnd: number;
  totalSpentYear: number;
  earnRatePercent: number;
  nextTier: MembershipTier | null;
  nextThresholdVnd: number | null;
  amountToNextTier: number;
  transactions: PointTransactionItem[];
}

export interface QrVerifyResult {
  valid: boolean;
  checkInState:
    | 'VALID'
    | 'CHECKED_IN'
    | 'ALREADY_CHECKED_IN'
    | 'NOT_PAID'
    | 'SHOWTIME_ENDED'
    | 'TOO_EARLY'
    | 'INVALID_SIGNATURE'
    | 'NOT_FOUND';
  message: string;
  requiresIdCheck?: boolean;
  pointsEarned?: number;
  ticket?: {
    id: number;
    bookingCode: string;
    qrToken?: string;
    status: string;
    price: number;
    checkedInAt?: string | null;
    seatLabel: string;
    seatType: string;
    movieTitle: string;
    ageRating: string;
    theaterName: string;
    roomName: string;
    startTime: string;
    endTime: string;
  };
}

export interface AuditLogItem {
  id: number;
  userId?: number | null;
  action: string;
  resource: string;
  resourceId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  details?: Record<string, any> | null;
  createdAt: string;
  user?: {
    id: number;
    username: string;
    fullName: string;
  } | null;
}

export interface RefundRequestItem {
  id: number;
  orderId: number;
  bookingCode?: string;
  movieTitle?: string;
  userId: number;
  reason: string;
  amount: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  processedBy?: number | null;
  processedAt?: string | null;
  note?: string | null;
  createdAt: string;
  user?: {
    id: number;
    username: string;
    fullName: string;
  };
}
