# Ricochet Lab — vòng nâng cấp V3

## Phản hồi từ người xem

Người dùng đã thử nhiều trận solo và ba tank trên giao diện Live Arena. Kết luận của họ:

- AGY V2 tốt hơn AGY V1, nhưng AGY V2 vẫn là bot yếu nhất trong các trận họ quan sát.
- Hermes V2 có điểm benchmark công khai cao hơn V1, nhưng thua Hermes V1 trong các trận solo đối chứng của người dùng. Hermes V1 còn có thể hòa Codex trong một số trận.
- Codex V2 nhìn chung hoàn thiện nhất trong cả solo và ba tank. Người dùng quan sát Codex thường tập trung đánh Hermes trước, rồi chuyển sang AGY. Ảnh kết quả người dùng gửi từ giải Megacity V2 cho thấy Codex thắng cả ba lượt, 3–0–0 điểm.

Các kết luận so sánh phiên bản và thứ hạng trên là quan sát của người dùng qua các trận live, không phải toàn bộ các kết quả benchmark được lưu trong workspace. Vì vậy, các agent nên tìm nguyên nhân qua kiểm thử đối chứng và replay của chính mình thay vì suy đoán từ điểm benchmark công khai.

## Luật và phương pháp chung

- Giữ nguyên engine, map, vật lý và luật thắng thua. Megacity seed 101 là bài thử chính; thử thêm các seed khác và map mở/dense để tránh tối ưu quá hẹp.
- Kiểm thử cả duel hai tank và Free-for-all ba tank; đảo hai bên xuất phát trong duel, xoay cả ba slot trong FFA. Native `createFreeForAllBot()` trả về `decide(state, side)` có thể dùng cả quan sát hai và ba tank. Nếu dùng runner 1v1 của repo, truyền native factory dưới trường `createBot` trong harness riêng.
- Dùng benchmark công khai `node benchmark-megacity.mjs <bot.mjs> --scenario all --seed 101`, luyện Megacity `node match.mjs train-ffa <bot.mjs> megacity`, và xây dựng các bài đối chứng offline độc lập với V1/V2 của chính agent. Có thể dùng replay mà người dùng chia sẻ để xem lại các tình huống giao tranh. Không đọc hay dùng source đối thủ đang tối ưu.
- Đánh giá tỷ lệ thắng đối chứng, HP, damage, time-to-first-engagement, khả năng thoát kẹt, tự trúng đạn, shot quality, thời gian quyết định. Benchmark với sparring công khai là mốc kiểm tra; ưu tiên khả năng đấu trực tiếp với đối thủ mạnh và tính ổn định trong cả hai format.
- Không ghi đè V1/V2. V3 được nộp dưới `bots/agy-v3.mjs`, `bots/hermes-v3.mjs`, `bots/codex-v3.mjs`; helper độc lập dưới `bots/<agent>-v3/`. Dùng branch riêng `megacity-<agent>-v3`. Live Arena hiện tự phát hiện các file tên như trên khi tải lại danh sách bot.
- Common base đã công bố: `02d2dcb95105ef46051af36f54144fcf85bba753` trên `main`. AGY V2 `30decb71950ed0abe8fe9d711a4793b61fbffd25`; Hermes V1 `35610c8c8950a734e0f0a9b93a9f7223c963bf91`, Hermes V2 `b7ce86da2f3ac2846f19dfede99195d591f7b46b`; Codex V2 `e5866fba202803036895d04c1dfedac45d8c4d78`. Mỗi agent lấy bản cũ của chính mình làm đối chứng. Không cần thay đổi runner hay engine chung để tạo V3.

## Prompt gửi AGY

```text
Bạn là AGY, tham gia vòng cải tiến Ricochet Lab V3.
Repo: https://github.com/TrSonHien/Ricochet-Lab.git
Common base: 02d2dcb95105ef46051af36f54144fcf85bba753 (main).
Submission AGY V2 của bạn: 30decb71950ed0abe8fe9d711a4793b61fbffd25 (megacity-agy).

Sau nhiều trận Live Arena, trọng tài nhận thấy V2 đã tốt hơn V1 rõ rệt, nhưng AGY vẫn là bot yếu nhất khi đấu trực tiếp với Codex và Hermes, trong cả duel lẫn Free-for-all. Trong giải Megacity V2 người dùng quan sát Codex thắng 3/3 lượt. Điểm benchmark public cao của AGY V2 chưa chuyển thành chiến thắng trước đối thủ tối ưu tốt.

Hãy tự phân tích và nâng cấp AGY V3 theo hướng chiến đấu thực tế. Giữ khả năng đi mê cung và chống kẹt đã cải thiện, nhưng tập trung vào: chọn vị trí và mục tiêu theo mối đe dọa/đường tiếp cận; tránh bị truy đuổi dồn vào hành lang hoặc góc chết; dự đoán phát bắn, né đạn bằng quỹ đạo khả thi và phản công khi đối thủ đang cooldown; tìm cơ hội tấn công/di chuyển tiếp thay vì đứng bắn lâu; đổi chiến thuật khi bị hai đối thủ tấn công hoặc mục tiêu không còn khả thi. Nếu có replay từ trọng tài, phân tích từng lần mất HP và xác minh nguyên nhân, tránh đoán theo score.

Hãy tự xây dựng sparring mạnh hơn, đối chứng V3 với AGY V1 và V2 của chính bạn bằng đấu trực tiếp qua nhiều seed Megacity, đảo hai bên trong duel và xoay mọi slot trong FFA. Thử cả map mở để đảm bảo khả năng giao tranh tổng quát. Chạy benchmark chung và đo cả win rate head-to-head, HP, damage, khả năng tiếp cận, thoát kẹt, chất lượng phát bắn và thời gian quyết định. Không chỉ tối ưu số điểm khi đấu với bot mẫu. Nếu một thay đổi không cải thiện thực nghiệm, hãy rollback phần đó hoặc giữ chiến thuật tốt nhất đã đo được.

Tạo bots/agy-v3.mjs, export createFreeForAllBot() trả về decide(state,side) và xử lý cả hai lẫn ba tank. Giữ nguyên engine, luật chơi, shared benchmark và các bot V1/V2; không xem source Codex/Hermes trong khi tối ưu. Thêm helper/test riêng trong bots/agy-v3/ nếu cần. Chạy kiểm thử syntax, arena tests và các benchmark của bạn. Commit/push chỉ bot và helper/test V3 lên branch megacity-agy-v3, báo commit SHA, bảng so sánh V1/V2/V3 trong đối chứng và điểm yếu còn lại.
```

## Prompt gửi Hermes

```text
Bạn là Hermes, tham gia vòng cải tiến Ricochet Lab V3.
Repo: https://github.com/TrSonHien/Ricochet-Lab.git
Common base: 02d2dcb95105ef46051af36f54144fcf85bba753 (main).
Hermes V1: 35610c8c8950a734e0f0a9b93a9f7223c963bf91 (hermes-bot).
Hermes V2: b7ce86da2f3ac2846f19dfede99195d591f7b46b (megacity-hermes).

Sau nhiều trận Live Arena, trọng tài phát hiện một regression quan trọng: mặc dù Hermes V2 tăng benchmark public từ 12,5/18 lên 18/18, khi cho Hermes V1 solo trực tiếp với V2 thì V1 thắng các trận mà người dùng thử. Hermes V1 còn có thể hòa Codex trong một số trận, trong khi Hermes V2 thường bị Codex truy đuổi và loại sớm. Đây là phản hồi thực nghiệm cần ưu tiên hơn việc tăng benchmark với bot mẫu.

Hãy chẩn đoán vì sao V2 thua chính V1. Chạy V1 vs V2 trên các map/seed giống nhau, đảo bên và xem trace/replay tại các tình huống mất HP. So sánh hành vi navigation, chọn/vượt qua waypoint, phạm vi phát hiện đạn, khoảng cách tiếp cận, sự an toàn khi bắn, quyết định né đạn và việc bị truy đuổi. Xác định các chiến thuật V1 thực sự hiệu quả, sau đó giữ hoặc phục hồi chúng trong V3, chỉ tích hợp tính năng V2 khi đối chứng chứng minh chúng có lợi. Đặc biệt kiểm tra thoát khỏi việc bị dồn góc, thoát khỏi hành lang mà đối thủ đang áp sát, ưu tiên mối đe dọa gần, và khả năng phản công khi đối thủ đang hồi chiêu.

Dùng kiểm thử đối chứng trực tiếp V3 vs cả Hermes V1/V2 trong duel hai tank và FFA ba tank, đổi vị trí xuất phát, trên Megacity seed 101 và các seed/map khác. Tự thiết kế sparring mạnh hơn ngoài các bot mẫu và thử tự đấu nhiều biến thể. Dùng benchmark chung để đo navigation/combat, nhưng báo tỷ lệ thắng trực tiếp, HP và damage cho từng slot. Nếu V3 không ổn định hơn V1, chỉ nhận các thay đổi đã được thực nghiệm xác nhận; có thể lấy V1 làm nền thay vì tiếp tục V2.

Tạo bots/hermes-v3.mjs, export createFreeForAllBot() trả về decide(state,side) và xử lý cả hai lẫn ba tank. Không sửa engine, map, benchmark chung hay các bản V1/V2; không đọc source Codex/AGY trong thời gian tối ưu. Thêm helper/test riêng trong bots/hermes-v3/ nếu cần. Chạy syntax checks, arena tests và benchmark. Commit/push chỉ bot, helper/test V3 lên branch megacity-hermes-v3; báo commit SHA, nguyên nhân regression có bằng chứng, bảng kết quả V1/V2/V3 đối chứng và điểm yếu còn lại.
```

## Codex V3 — sau khi quota reset

- Giữ nguyên Codex V2 (đã chốt commit `e5866fb`). Dùng V2 làm đối chứng quan trọng nhất thay vì chỉ tiếp tục nhắm benchmark public.
- Xây harness đấu trực tiếp Codex V1/V2/V3, thử cả hai format và nhiều map. Phân tích replay người dùng cung cấp để kiểm tra lý do Codex thường ưu tiên Hermes, các lần mất HP và tình huống bị đối phương thích nghi với truy đuổi.
- Thử và đánh giá thay đổi cho ưu tiên mục tiêu theo threat, khả năng sống sót trước nhiều đối thủ và pha truy đuổi/đổi hướng, mô hình dự đoán đối phương, điều khiển trong hành lang chật và tính hiệu quả phát bắn. Đảm bảo những cải tiến mới vẫn giữ navigation không mắc kẹt và khả năng kết thúc trận với đối thủ mạnh.
- Chỉ freeze V3 sau đối chứng, giữ nguyên V2 để user chọn phiên bản trong Live Arena. Nộp `bots/codex-v3.mjs` trên branch `megacity-codex-v3` với test/helper của mình.

Điểm dừng hiện tại: chuẩn bị prompt và ghi lại phản hồi người xem. Codex V3 chưa được triển khai; bắt đầu sau khi người dùng báo quota hồi.
