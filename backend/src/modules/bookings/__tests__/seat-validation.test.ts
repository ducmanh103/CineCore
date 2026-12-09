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
      isAisleAfter: false,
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

  it('Quy tắc 1: Cấm bỏ trống 1 ghế sát lối đi giữa hàng 8 ghế (khi phòng có cấu hình lối đi)', () => {
    // Hàng 8 ghế có lối đi tường minh giữa 4 và 5 -> Segment 1: [1,2,3,4], Segment 2: [5,6,7,8]
    const seats = makeRow('A', 8, { 4: { isAisleAfter: true } });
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
      4: { isAisleAfter: true },
    });
    // Segment trái [1,2,3,4], 1 & 2 đã bán -> khe [3,4] độ dài = 2
    const res = validateOrphanSeats(seats, [seats[2].id]);
    assert.equal(res.valid, true);
  });

  it('Không phạt oan khách nếu ở đầu kia đoạn đã có sẵn 1 ghế lẻ từ trước', () => {
    const seats = makeRow('A', 8, {
      2: { occupancy: 'BOOKED' }, // A1 đã lẻ sẵn từ người mua A2 trước đó
      4: { isAisleAfter: true },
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

  it('Hàng 6 ghế không có lối đi giữa: chọn E3 hoặc [E3, E4] hợp lệ, chọn E2 chỉ báo E1', () => {
    const seats = makeRow('E', 6);
    assert.equal(seats.some((s) => s.isAisleAfter), false);

    // Chọn E3 -> trái còn [E1, E2] (2 ghế), phải còn [E4, E5, E6] (3 ghế) => hợp lệ
    const resMid = validateOrphanSeats(seats, [seats[2].id]);
    assert.equal(resMid.valid, true);

    // Chọn cặp [E3, E4] => hợp lệ
    const resPair = validateOrphanSeats(seats, [seats[2].id, seats[3].id]);
    assert.equal(resPair.valid, true);

    // Chọn E2 -> chỉ bỏ trống duy nhất E1 sát biên trái (không kẹt E3)
    const resEdge = validateOrphanSeats(seats, [seats[1].id]);
    assert.equal(resEdge.valid, false);
    assert.equal(resEdge.violations.length, 1);
    assert.equal(resEdge.violations[0].code, 'EDGE_SINGLE');
    assert.equal(resEdge.violations[0].seatLabel, 'E1');
  });

  it('Hàng 10 ghế liền kề không lối đi [1..10]: 5 cặp đôi đặt trọn cùng 1 hàng', () => {
    const seats = makeRow('D', 10);
    assert.equal(seats.some((s) => s.isAisleAfter), false);

    // Cặp 1 chọn thẳng chính giữa [D5, D6] -> hai bên mỗi bên còn chẵn 4 ghế ([1..4] và [7..10]) -> hợp lệ
    const c1 = validateOrphanSeats(seats, [seats[4].id, seats[5].id]);
    assert.equal(c1.valid, true);

    // Khi [D5, D6] đã đặt, 4 cặp còn lại [D1,D2], [D3,D4], [D7,D8], [D9,D10] đều hợp lệ
    const afterMidBooked = makeRow('D', 10, {
      5: { occupancy: 'BOOKED' },
      6: { occupancy: 'BOOKED' },
    });
    assert.equal(validateOrphanSeats(afterMidBooked, [seats[0].id, seats[1].id]).valid, true);
    assert.equal(validateOrphanSeats(afterMidBooked, [seats[2].id, seats[3].id]).valid, true);
    assert.equal(validateOrphanSeats(afterMidBooked, [seats[6].id, seats[7].id]).valid, true);
    assert.equal(validateOrphanSeats(afterMidBooked, [seats[8].id, seats[9].id]).valid, true);
  });

  it('Nhóm 7 người đặt [D3..D8] + [E8] hợp lệ (không áp luật bắt buộc liền nhau)', () => {
    const rowD = makeRow('D', 10);
    const rowE = makeRow('E', 10);
    const allSeats = [...rowD, ...rowE];

    // [D3..D8] (còn D1-D2, D9-D10 chẵn) + E8 (còn E1..E7 và E9-E10 đều >= 2 ghế) -> hợp lệ
    const res = validateOrphanSeats(allSeats, [
      rowD[2].id,
      rowD[3].id,
      rowD[4].id,
      rowD[5].id,
      rowD[6].id,
      rowD[7].id,
      rowE[7].id,
    ]);
    assert.equal(res.valid, true);
  });

  it('Ngoại lệ khe 3 ghế kẹp sẵn: cho phép cặp đôi đặt 2 ghế liền nhau, vẫn chặn 1 ghế giữa', () => {
    // Hàng 10 ghế liền kề: D5 và D9 đã BOOKED -> khe kẹp sẵn ở giữa là [D6, D7, D8] (độ dài 3)
    const seats = makeRow('D', 10, {
      5: { occupancy: 'BOOKED' },
      9: { occupancy: 'BOOKED' },
    });

    // Cặp đôi chọn [D6, D7] hoặc [D7, D8] -> hợp lệ
    assert.equal(validateOrphanSeats(seats, [seats[5].id, seats[6].id]).valid, true);
    assert.equal(validateOrphanSeats(seats, [seats[6].id, seats[7].id]).valid, true);

    // Khách lẻ chọn 1 ghế ở giữa [D7] -> vẫn bị chặn vì làm phát sinh 2 ghế lẻ D6 & D8
    const singleMid = validateOrphanSeats(seats, [seats[6].id]);
    assert.equal(singleMid.valid, false);
    assert.equal(singleMid.violations.length, 2);
    assert.ok(singleMid.violations.some((v) => v.seatLabel === 'D6'));
    assert.ok(singleMid.violations.some((v) => v.seatLabel === 'D8'));
  });
});
