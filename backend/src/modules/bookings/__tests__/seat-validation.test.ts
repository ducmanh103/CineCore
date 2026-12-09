import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { validateOrphanSeats, SeatValidationNode } from '../seat-validation.service';

function makeRow(
  row: string,
  count: number,
  overrides: Record<number, Partial<SeatValidationNode>> = {},
): SeatValidationNode[] {
  const list: SeatValidationNode[] = [];
  for (let i = 1; i <= count; i++) {
    const id = (row.charCodeAt(0) - 65) * 20 + i;
    list.push({
      id,
      seatRow: row,
      seatNumber: i,
      seatType: 'STANDARD',
      occupancy: 'AVAILABLE',
      physicalStatus: 'ACTIVE',
      isAisleAfter: count >= 6 ? i === Math.floor(count / 2) : false,
      ...(overrides[i] || {}),
    });
  }
  return list;
}

describe('validateOrphanSeats (3 Quy tắc ghế lẻ chuẩn CGV/Lotte)', () => {
  it('Quy tắc 1: Cấm bỏ trống 1 ghế sát biên trái', () => {
    const seats = makeRow('A', 4, { 1: { isAisleAfter: false }, 2: { isAisleAfter: false } });
    // Segment [1, 2, 3, 4], chọn [2, 3] -> bỏ trống ghế 1 sát biên trái
    const res = validateOrphanSeats(seats, [seats[1].id, seats[2].id]);
    assert.equal(res.valid, false);
    assert.equal(res.violations[0].code, 'EDGE_SINGLE');
    assert.equal(res.violations[0].seatLabel, 'A1');
  });

  it('Quy tắc 1: Cấm bỏ trống 1 ghế sát biên phải', () => {
    const seats = makeRow('A', 4);
    // Chọn [2, 3] -> bỏ trống ghế 4 sát biên phải
    const res = validateOrphanSeats(seats, [seats[1].id, seats[2].id]);
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'EDGE_SINGLE' && v.seatLabel === 'A4'));
  });

  it('Quy tắc 1: Cấm bỏ trống 1 ghế sát lối đi giữa hàng 8 ghế', () => {
    // Hàng 8 ghế có lối đi giữa 4 và 5 -> Segment 1: [1,2,3,4], Segment 2: [5,6,7,8]
    const seats = makeRow('A', 8);
    // Chọn [2, 3] -> bỏ trống A1 (biên trái) và A4 (sát lối đi)
    const res = validateOrphanSeats(seats, [seats[1].id, seats[2].id]);
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'EDGE_SINGLE' && v.seatLabel === 'A4'));
  });

  it('Quy tắc 2: Cấm bỏ trống 1 ghế ở giữa hai ghế vừa chọn', () => {
    const seats = makeRow('A', 5);
    // Chọn [1, 3] -> bỏ trống A2 ở giữa
    const res = validateOrphanSeats(seats, [seats[0].id, seats[2].id]);
    assert.equal(res.valid, false);
    assert.ok(res.violations.some((v) => v.code === 'MIDDLE_SINGLE' && v.seatLabel === 'A2'));
  });

  it('Quy tắc 2: Cấm chọn đúng ghế giữa trong khe trống 3 ghế làm phát sinh 2 ghế lẻ', () => {
    const seats = makeRow('A', 5, {
      1: { occupancy: 'BOOKED' },
      5: { occupancy: 'BOOKED' },
    });
    // Khe trống [2, 3, 4], chọn [3] -> để lại A2 và A4 đơn độc
    const res = validateOrphanSeats(seats, [seats[2].id]);
    assert.equal(res.valid, false);
    assert.equal(res.violations.length, 2);
    assert.ok(res.violations.every((v) => v.code === 'MIDDLE_SINGLE'));
  });

  it('Quy tắc 3 (Ngoại lệ): Khe đúng 2 ghế kẹp giữa biên trái và ghế đã bán -> Cho phép chọn 1 ghế', () => {
    const seats = makeRow('A', 4, {
      3: { occupancy: 'BOOKED' },
      4: { occupancy: 'BOOKED' },
    });
    // Pre-existing gap: [1, 2] có độ dài = 2
    const res1 = validateOrphanSeats(seats, [seats[0].id]);
    assert.equal(res1.valid, true);
    const res2 = validateOrphanSeats(seats, [seats[1].id]);
    assert.equal(res2.valid, true);
  });

  it('Quy tắc 3 (Ngoại lệ): Khe đúng 2 ghế kẹp giữa 2 ghế đã bán -> Cho phép chọn 1 ghế', () => {
    const seats = makeRow('A', 4, {
      1: { occupancy: 'BOOKED' },
      4: { occupancy: 'BOOKED' },
    });
    // Khe [2, 3] độ dài = 2 kẹp giữa A1 và A4
    const res = validateOrphanSeats(seats, [seats[1].id]);
    assert.equal(res.valid, true);
  });

  it('Quy tắc 3 (Ngoại lệ): Khe đúng 2 ghế kẹp giữa ghế đã bán và lối đi -> Cho phép chọn 1 ghế', () => {
    const seats = makeRow('A', 8, {
      1: { occupancy: 'BOOKED' },
      2: { occupancy: 'BOOKED' },
    });
    // Segment trái [1,2,3,4], 1 & 2 đã bán -> khe [3,4] độ dài = 2
    const res = validateOrphanSeats(seats, [seats[2].id]);
    assert.equal(res.valid, true);
  });

  it('Không phạt oan khách nếu ở đầu kia đoạn đã có sẵn 1 ghế lẻ từ trước', () => {
    const seats = makeRow('A', 8, {
      2: { occupancy: 'BOOKED' }, // A1 đã lẻ sẵn từ người mua A2 trước đó
    });
    // Segment trái [1,2,3,4]: A1 lẻ sẵn, A2 đã bán, khách chọn [3, 4] sát lối đi -> Hợp lệ
    const res = validateOrphanSeats(seats, [seats[2].id, seats[3].id]);
    assert.equal(res.valid, true);
  });

  it('Ghế bảo trì (MAINTENANCE) đóng vai trò rào cản biên giống tường/lối đi', () => {
    const seats = makeRow('A', 5, {
      3: { physicalStatus: 'MAINTENANCE' },
      4: { occupancy: 'BOOKED' },
    });
    // Segment trái [1, 2] độ dài = 2 -> khe 2 ghế kẹp sẵn -> chọn A1 hợp lệ
    const res = validateOrphanSeats(seats, [seats[0].id]);
    assert.equal(res.valid, true);
  });

  it('Ghế MY_PENDING của chính user được coi là trống khi đổi cụm ghế', () => {
    const seats = makeRow('A', 4, {
      1: { occupancy: 'MY_PENDING' },
      2: { occupancy: 'MY_PENDING' },
    });
    // User chọn [3, 4] sát biên phải (A1, A2 sẽ tự hủy và trở thành khe trống 2 ghế)
    const res = validateOrphanSeats(seats, [seats[2].id, seats[3].id]);
    assert.equal(res.valid, true);
  });

  it('Ghế đôi (COUPLE) có coupleGroupId bắt buộc chọn trọn cặp', () => {
    const seats: SeatValidationNode[] = [
      {
        id: 101,
        seatRow: 'G',
        seatNumber: 1,
        seatType: 'COUPLE',
        occupancy: 'AVAILABLE',
        physicalStatus: 'ACTIVE',
        coupleGroupId: 'G-1-2',
      },
      {
        id: 102,
        seatRow: 'G',
        seatNumber: 2,
        seatType: 'COUPLE',
        occupancy: 'AVAILABLE',
        physicalStatus: 'ACTIVE',
        coupleGroupId: 'G-1-2',
      },
    ];
    const invalid = validateOrphanSeats(seats, [101]);
    assert.equal(invalid.valid, false);
    assert.equal(invalid.violations[0].code, 'COUPLE_INCOMPLETE');

    const valid = validateOrphanSeats(seats, [101, 102]);
    assert.equal(valid.valid, true);
  });
});
