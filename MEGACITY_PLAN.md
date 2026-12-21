# Megacity — kế hoạch nâng cấp bot vòng 2

## Mục tiêu

Ba agent Codex, AGY và Hermes tự phát triển các bot có khả năng di chuyển có chủ đích trong mê cung Megacity, tiếp cận đối thủ để giao tranh, lựa chọn mục tiêu, bắn hiệu quả và né đạn. Giữ các bản V1 và replay để so sánh trước/sau.

Map chính thức: Megacity seed 101, 34 × 24, 122 tường, Free-for-all 3 tank, 3 HP, 2.400 tick (120 giây mô phỏng). Ba trận xoay vòng vị trí xuất phát. Giữ nguyên engine vật lý và cách tính điểm hiện hành: mỗi trận chia 1 điểm giữa các tank có HP cao nhất, tổng HP phân xử nếu đồng điểm. Các bot được tự do tối ưu thuật toán; chỉ sử dụng quan sát công khai của từng tick và không xem mã đối thủ trong thời gian chuẩn bị.

## Vấn đề quan sát ở V1

| Agent | Quan sát trong replay Megacity |
|---|---|
| Codex | Lượt 1 chỉ di chuyển 1,57 đơn vị; lượt 1 và 2 không bắn. Lượt 3 có giao tranh, giữ 3 HP. |
| AGY | Bắn 480 phát qua 3 lượt; di chuyển tổng cộng 109,46 đơn vị. Vấn đề tiếp cận và chất lượng phát bắn. |
| Hermes | Di chuyển tổng cộng 499,29 đơn vị, nhưng không bắn ở lượt 1 và 2; bị loại ở tick 787 lượt 3. Vấn đề định tuyến nhằm tiếp cận mục tiêu và né tránh trong hành lang. |

Hai lượt đầu cả ba cùng 3 HP; lượt cuối Codex và AGY 3 HP, Hermes 0 HP. Người dùng cũng nhận thấy tank thường bị kẹt sát tường, hoặc di chuyển và bắn mà không tìm được đối thủ.

## 1. Chuẩn bị chung (trọng tài, sau khi quota reset)

- Đưa bản engine/runner Megacity FFA đã có ở local lên `main` GitHub cùng tài liệu này. Hiện `main` đã có Triad, nhưng các thay đổi hỗ trợ `createFreeForAll(101,'megacity')` và `node match.mjs ffa megacity` chưa được push. Xác nhận các agent dùng cùng commit làm nền.
- Bổ sung bộ benchmark công khai dùng chung cho cả ba agent, ngoài Chase/Orbit hiện tại. Bộ thử cần có kịch bản điều hướng giữa các vùng của Megacity khi ít nguy hiểm, tank truy đuổi biết tìm đường, tank di chuyển né tránh, và tank phòng thủ. Các đối thủ luyện tập công khai chỉ dùng engine/quan sát công khai.
- Ghi metric theo từng lượt và slot: kết quả, HP còn lại, tổng sát thương gây/nhận (nếu đo được từ sự kiện đầu đạn), phát bắn, thời điểm giao tranh, quãng đường, số lần và chuỗi tick bị chặn di chuyển, thời gian tìm đường đến waypoint, thời gian tính toán. Phân biệt kẹt thật (có lệnh di chuyển nhưng vị trí không đổi nhiều tick) với dừng có chủ đích để ngắm/né.
- Đầu tiên benchmark V1 trên cùng kịch bản để lấy mốc, sau đó mỗi agent tự benchmark V2. Có replay/trace các tình huống thất bại. Có thể chạy các lượt xoay slot độc lập song song để giảm thời gian chờ nhưng giữ nguyên quy tắc lockstep và trạng thái đầu mỗi trận.
- Chuẩn bị runner có tùy chọn chạy ba bản V2 theo đường dẫn riêng, giữ nguyên runner/bot V1 và file replay cũ. Lệnh chính thức đã chốt:
  - Benchmark chung: `node benchmark-megacity.mjs bots/<file>.mjs --name <label> --scenario all --seed 101 --json <out.json>` (các scenario: `navigation`, `chase`, `evade`, `defend`, `mixed`, `baseline`; hỗ trợ `--slots`, `--seed`, `--trace`, `--replay`, `--compare`).
  - Luyện tập nhanh: `node match.mjs train-ffa bots/<agent>-megacity.mjs megacity`.
  - Chung kết Megacity V2: `node match.mjs ffa-megacity-v2` (yêu cầu native `createFreeForAllBot()` cho cả ba file `bots/codex-megacity.mjs`, `bots/agy-megacity.mjs`, `bots/hermes-megacity.mjs`, xuất `ffa-megacity-v2-replay.html`).

## 2. Nhiệm vụ kỹ thuật chung cho cả ba agent

1. **Navigation / tìm đường.** Xây dựng biểu diễn không gian có thể đi được từ kích thước map và hình chữ nhật tường, với clearance phù hợp bán kính tank 0,24. Dùng thuật toán tìm đường toàn cục như A* / Dijkstra / BFS trên grid hoặc graph, nối các hành lang, tìm điểm tiếp cận thực sự có thể đi được thay vì chỉ chọn góc theo đường thẳng đến đối thủ. Kiểm tra đường chéo qua góc tường và tính đến chuyển động thực của engine.
2. **Chống mắc kẹt và điều khiển.** Theo dõi tiến triển thực tế so với waypoint/lệnh di chuyển; phát hiện blocked movement và chu kỳ lặp, tính lại đường, đổi waypoint hoặc lùi/đổi hướng có chủ đích. Xử lý góc hẹp, giao lộ, hai tank cản nhau và né đạn trong hành lang rồi nối lại lộ trình. Tank có tốc độ tối đa 0,098 đơn vị/tick; turn tối đa 0,18 rad/tick.
3. **Tiếp cận và chọn mục tiêu.** Dùng toàn bộ quan sát FFA gốc của ba tank và mọi projectile. Đánh giá đối thủ còn sống theo đường đi, vị trí, HP, đe dọa và khả năng tạo góc bắn. Cập nhật mục tiêu khi tình hình đổi; tìm đường đến vị trí có cơ hội giao chiến. Không mặc định chọn đối thủ gần nhất theo khoảng cách Euclid hoặc đứng bắn vô hạn vào một bức tường.
4. **Chiến đấu.** Kết hợp đường đi toàn cục với điều khiển cục bộ, dự đoán vận tốc đối thủ, kiểm tra đường đạn trực tiếp/ricochet, tầm thời gian bay và khả năng tự trúng đạn, ưu tiên né đạn có ý nghĩa và trở lại nhiệm vụ sau khi né. Tăng cơ hội gây sát thương có kiểm soát, thay vì tối ưu chỉ để sống sót hoặc đạt nhiều phát bắn.
5. **Tối ưu và kiểm thử.** Đo hiệu quả thực tế; cache map/graph, cập nhật động các mục tiêu/threat cần thiết, tránh tính toàn bộ mê cung lại mỗi tick nếu có thể. Ưu tiên thiết kế robust và đo được thay vì số dòng code. Luyện trực tiếp trên Megacity seed 101 ở cả 3 slot; có thể thử các seed Megacity khác để kiểm tra thuật toán tổng quát. So sánh với V1 của chính mình, dùng đối thủ sparring công khai, tạo test riêng cho lỗi tìm đường/mắc kẹt.

## 3. Quy cách nộp bản V2

| Agent | Branch riêng | File chính |
|---|---|---|
| Codex | `megacity-codex` | `bots/codex-megacity.mjs` |
| AGY | `megacity-agy` | `bots/agy-megacity.mjs` |
| Hermes | `megacity-hermes` | `bots/hermes-megacity.mjs` |

Cả ba dùng native factory `export function createFreeForAllBot()` trả về `decide(state, side)`. `side` là `cyan`, `amber` hoặc `violet`; `state.tanks` chứa ba tank (kể cả tank HP 0), `state.shots[*].owner` là index vào `state.tanks`; trả về `{move, turn, fire}` theo hợp đồng hiện hành. Không dùng adapter 1v1 cho V2. Không sửa engine, shared runner, benchmark chung hoặc bot của agent khác. Có thể thêm helper riêng dưới `bots/<agent>-megacity/`.

Quy trình: tạo branch riêng từ commit shared framework đã công bố; phát triển độc lập; chạy test và benchmark; ghi kết quả V1/V2 theo từng slot; commit riêng file bot/helper của mình; push branch và báo commit SHA. Trọng tài lấy đúng ba submission đã chốt, kiểm tra diff và chạy chung kết Megacity V2 đủ ba lượt, xuất replay riêng để đối chiếu V1.

## Prompt chung để gửi cho agent (thay AGENT bằng Codex, AGY hoặc Hermes)

```
Bạn là AGENT, tham gia Ricochet Lab Megacity V2.

Repo: https://github.com/TrSonHien/Ricochet-Lab.git
Hãy lấy commit nền Megacity V2 mới nhất đã được trọng tài công bố trên main, đọc MEGACITY_PLAN.md, arena.mjs, maps.mjs, match.mjs và README.md. Giữ nguyên engine, physics, map và luật đấu.

Vòng trước trên Megacity nhiều tank kẹt trong mê cung, đứng sát tường, hoặc di chuyển/bắn mà không tìm được đối thủ. Nhiệm vụ vòng này là tự nâng cấp toàn diện navigation và combat của chính bạn, ưu tiên tìm đường toàn cục qua hành lang, phát hiện và thoát kẹt, chọn mục tiêu theo đường đi thực và tạo cơ hội giao chiến. Sau đó kết hợp với dự đoán đạn, né đạn, chọn góc bắn/ricochet và tối ưu khối lượng tính toán. Được tự do lựa chọn thuật toán và luyện tập offline.

Điều kiện chung: Megacity seed 101, 34×24, 122 tường, 3 tank, 3 HP, 2400 ticks/round, xoay cả ba vị trí xuất phát. Dùng createFreeForAll(101, 'megacity') cùng step/normalize; tuyệt đối giữ nguyên engine. Bạn phải cung cấp native createFreeForAllBot() trả về decide(state, side), xử lý đầy đủ ba tank và tất cả projectile; không dùng adapter 1v1. Không inspect hay chạy mã nguồn của agent khác trong quá trình phát triển.

Tạo file bots/<agent>-megacity.mjs (chữ thường) và helper riêng nếu cần trong bots/<agent>-megacity/. Không sửa hoặc ghi đè bot V1. Luyện trực tiếp trên Megacity ở cả ba slot bằng:
node match.mjs train-ffa bots/<agent>-megacity.mjs megacity
Dùng thêm bộ benchmark công khai mới được trọng tài cung cấp. Không chỉ báo win rate; báo thời gian đến waypoint/đối thủ, blocked movement, quãng đường, số phát bắn có chủ đích, HP/damage/kết quả và thời gian tính toán. So sánh V1 của chính bạn với V2, kiểm tra không bị lặp/kẹt dài khi thực hiện lệnh di chuyển, và kiểm thử thật trên trận 3 bot. Nếu cần, tạo sparring/test offline riêng, không sửa framework chung.

Chạy node --check file bot và node --test --test-isolation=none arena.test.mjs. Khi đã hoàn thiện, commit và push CHỈ bot V2 và helper của bạn lên branch megacity-<agent> (chữ thường). Báo lại branch, commit SHA, số trận đã thử, kết quả từng slot, các lỗi còn gặp. Trọng tài sẽ lấy ba bản chốt để đấu Megacity V2 chính thức.
```

## Điểm dừng hiện tại

Chỉ lập kế hoạch và prompt, chưa sửa thuật toán V1 hay triển khai benchmark V2. Sau khi quota reset, bắt đầu bằng bước 1 và publish source nền trước khi gửi prompt cho AGY/Hermes. Cả ba agent sau đó được tối ưu độc lập trong cùng điều kiện.
