// Reviewed source keys are Japanese UI text, never database identifiers.
// First-pass translations: industry terminology still requires staff review.
const rows = `
この1回の計量を削除しますか？|删除这一笔称量吗？|Delete this one reading?|Xóa lần cân này?
選択した1回だけが対象です。他の計量と履歴は残します。|只处理选中的这一笔。保留其他称量和历史。|Only the selected reading is affected. Other readings and history are retained.|Chỉ xử lý lần cân đã chọn. Giữ các lần cân khác và lịch sử.
現在の来場状態では、この計量を削除できません。|当前来场状态不允许删除这一笔，请检查状态。|This reading cannot be deleted in the current visit state. Check its status.|Không thể xóa lần cân này ở trạng thái lượt xe hiện tại. Hãy kiểm tra trạng thái.
入力内容を保持しています。現在の明細を確認してください。|输入已保留，请检查当前明细。|Your input is kept. Check the current details.|Dữ liệu đã được giữ lại. Hãy kiểm tra chi tiết hiện tại.
原入力を確認してください。|请检查原输入。|Check the original input.|Hãy kiểm tra dữ liệu gốc.
明細の識別を確認してください。|请检查明细标识。|Check the reading identity.|Hãy kiểm tra mã chi tiết.
明細の識別が重複しています。|明细标识重复，请检查原明细。|Reading identities are duplicated. Check the original details.|Mã chi tiết bị trùng. Hãy kiểm tra chi tiết gốc.
未入力明細の識別を確認してください。|请检查未完成明细的标识。|Check the unfinished reading identity.|Hãy kiểm tra mã chi tiết chưa hoàn tất.
計量の識別が重複しています。|称重记录标识重复，请检查原记录。|Weighing identities are duplicated. Check the original records.|Mã lần cân bị trùng. Hãy kiểm tra bản ghi gốc.
この品目の全計量を削除|删除本品目的全部称重记录|Delete all readings for this item|Xóa tất cả lần cân của mặt hàng này
計量業務|计量作业|Weighing work|Công việc cân
計量明細|计量明细|Weighing details|Chi tiết cân
重量を追加|新增重量|Add weight|Thêm khối lượng
控除を変更|修改扣重|Change deduction|Sửa phần trừ
車番|车号|Plate|Biển số
操作メニュー|操作菜单|Actions menu|Menu thao tác
明細へ戻る|返回明细|Back to details|Quay lại chi tiết
品目・重量の選択|选择品目或重量|Choose item or weight|Chọn mặt hàng hoặc khối lượng
どちらから入力しますか？|从哪项开始录入？|Where would you like to start?|Bạn muốn nhập từ đâu?
品目から入力|先录品目|Start with item|Nhập mặt hàng trước
先に品目を選んで重量を入力します|先选品目，再录重量|Choose the item, then enter weight|Chọn mặt hàng rồi nhập khối lượng
先に重量を入力して品目を選びます|先录重量，再选品目|Enter weight, then choose the item|Nhập khối lượng rồi chọn mặt hàng
先品名|先品目|Item first|Mặt hàng trước
先重量|先重量|Weight first|Khối lượng trước
記録して次の計量|记录并继续下一笔|Record and continue|Ghi và nhập lần tiếp theo
控除・分出|扣重／分出|Deduct / split|Trừ / tách
ゴミ控除・材料分出|垃圾扣重与材料分出|Garbage deduction and material split|Trừ rác và tách vật liệu
ゴミ控除|垃圾扣重|Garbage deduction|Trừ rác
ゴミ控除を追加|追加垃圾扣重|Add garbage deduction|Thêm phần trừ rác
材料分出|材料分出|Material split|Tách vật liệu
材料を分ける|分出其他材料|Split material|Tách vật liệu khác
原実称|原始实称|Original gross|Khối lượng cân gốc
原実称は変更しません。|不改原始实称。|The original gross stays unchanged.|Giữ nguyên khối lượng cân gốc.
元品目の正味|原品目净重|Source item net|Khối lượng tịnh mặt hàng gốc
正味合計|净重合计|Total net|Tổng khối lượng tịnh
うち分出先の再計量|其中分出材料再次称量|Includes reweighed split material|Trong đó vật liệu tách đã cân lại
分出先|分出到|Split to|Tách sang
分出先の品目を選ぶ|选择分出材料的品目|Choose split item|Chọn mặt hàng được tách
割り当て先|分配类型|Allocation type|Loại phân bổ
割り当て重量|分配重量|Allocated weight|Khối lượng phân bổ
今回のゴミ重量|本次垃圾重量|This garbage weight|Khối lượng rác lần này
分出する重量|分出重量|Split weight|Khối lượng tách
新しい分出明細|新增分出明细|New split detail|Dòng vật liệu tách mới
この既存計量と関連付ける|关联这笔已有称量|Link this existing reading|Liên kết lần cân đã có
分出先はゴミ控除ではありません。再計量として追加しません。|分出材料不是垃圾，不新增为一次实称。|Split material is not garbage and does not add a new weighing.|Vật liệu tách không phải rác, không tạo lần cân mới.
既存の計量と関連付け済み・二重加算なし|已关联原有称量，不重复计入|Linked to existing reading; not counted twice|Đã liên kết lần cân cũ, không cộng hai lần
元の計量から分出・新しい実称ではありません|来自原称量分出，不是新实称|Split from the original reading; not a new weighing|Tách từ lần cân gốc, không phải lần cân mới
この項目を修正|修改这一项|Edit this entry|Sửa mục này
控除・分出の履歴|扣重与分出历史|Deduction and split history|Lịch sử trừ và tách
この割り当てを修正|修改这笔分配|Update this allocation|Sửa phân bổ này
この割り当てを記録|记录这笔分配|Record this allocation|Ghi phân bổ này
この項目だけを修正し、変更前の重量を履歴に残します。|只修改这一项，原值留在历史中。|Only this entry changes; its old weight stays in history.|Chỉ sửa mục này, giữ khối lượng cũ trong lịch sử.
既存の控除とは別に追加します。元の計量と履歴は残ります。|另外追加，保留原称量及已有扣重历史。|Add a separate entry; keep the original reading and history.|Thêm mục riêng, giữ lần cân gốc và lịch sử.
重量品目を選択してください。|请选择按重量计的品目。|Choose a weight-based item.|Chọn mặt hàng tính theo khối lượng.
割り当て済みの原実称・品目はこの入口では変更できません。控除・分出の項目を選んで修正してください。|有扣重或分出记录，不能在此改原实称或品目。请修改对应分配项。|This reading has allocations. Edit the deduction or split entry, not its original gross or item here.|Lần cân có phân bổ. Sửa mục trừ hoặc tách, không sửa cân gốc hay mặt hàng tại đây.
控除・分出と関連する計量は削除できません。履歴を確認してください。|不能删除已关联扣重或材料分出的称量，请先检查历史。|A reading linked to deductions or splits cannot be deleted here. Check its history.|Không thể xóa lần cân có liên kết trừ hoặc tách. Kiểm tra lịch sử.
材料分出は本機デモのみです。正式採用・精算には未接続です。|材料分出目前仅本机演示，未接正式采用及结算。|Material split is local demo only, not connected to formal adoption or settlement.|Tách vật liệu chỉ là mô phỏng tại máy, chưa nối xác nhận hay thanh toán chính thức.
品目を検索|搜索品目|Search items|Tìm mặt hàng
一致する品目がありません|没有匹配品目|No matching items|Không có mặt hàng phù hợp

重量と元の記録を確認してください。控除と材料分出の合計は原実称を超えられません。|请检查重量及原记录，扣重与材料分出合计不能超过原实称。|Check the weight and original reading. Deductions and splits cannot exceed gross.|Kiểm tra khối lượng và cân gốc; tổng trừ và tách không vượt cân gốc.
計量を選ぶ|选择称量|Choose reading|Chọn lần cân
実称合計|实称合计|Total gross|Tổng thực cân
数量を入力|输入数量|Enter quantity|Nhập số lượng
重量を入力|输入重量|Enter weight|Nhập khối lượng
実称を修正|修改实称|Edit gross weight|Sửa khối lượng thực cân
控除を入力|输入扣重|Enter deduction|Nhập khấu trừ
入力なし|未输入|Not entered|Chưa nhập
品目を追加|新增品目|Add item|Thêm mặt hàng
重量から入力|先录重量|Start with weight|Nhập khối lượng trước
数量|数量|Quantity|Số lượng
明細|明细|Reading|Lần cân
未入力明細|未完整明细|Incomplete readings|Lần cân chưa đủ thông tin
品目未選択|品目未选择|Item not selected|Chưa chọn mặt hàng
重量未入力|重量未输入|Weight not entered|Chưa nhập khối lượng
単位未選択|单位未确定|Unit not selected|Chưa chọn đơn vị
品目を補う|补品目|Add item|Bổ sung mặt hàng
重量を補う|补重量|Add weight|Bổ sung khối lượng
品目は後から選べます|品目可以后补|You can add the item later|Có thể chọn mặt hàng sau
次の明細へ|下一笔明细|Next reading|Lần cân tiếp theo
品目または重量を入力してください。|请先录品目或重量。|Enter an item or weight first.|Nhập mặt hàng hoặc khối lượng trước.
未入力の明細があります。品目と重量を確認してください。|有未完整明细，请补齐品目与重量。|Complete the missing items and weights first.|Bổ sung mặt hàng và khối lượng còn thiếu.
選択した未入力明細を取り消します。原入力は履歴に残します。|取消选中的未完整明细，原输入保留在历史中。|Cancel this incomplete reading; keep the original input in history.|Hủy lần cân chưa đủ thông tin; giữ dữ liệu gốc trong lịch sử.
実称|实称|Gross weight|Khối lượng cân
控除|扣重|Deduction|Khấu trừ
正味|净重|Net weight|Khối lượng tịnh
粉塵・ゴミの控除|粉尘／垃圾扣重|Dust / garbage deduction|Trừ bụi / rác
控除重量は0以上、実称重量以下で入力してください。|扣重须不小于0且不大于实称。|Deduction must be between zero and gross weight.|Khấu trừ phải từ 0 đến khối lượng cân.
数量品目には重量控除を入力できません。|按数量计的品目不能扣公斤数。|Counted items cannot have a weight deduction.|Hàng tính theo số lượng không được trừ khối lượng.
新しい来場|新来场|New visit|Lượt xe mới
現場作業中|现场作业中|Field work|Đang làm tại bãi
内場待ち|等待内场|Office queue|Chờ văn phòng
受付・対応|接收与办理|Intake & processing|Tiếp nhận và xử lý
内場受付待ち|等待内场接手|Awaiting office|Chờ văn phòng tiếp nhận
内場対応中|内场办理中|Office processing|Văn phòng đang xử lý
内場対応中 · 閲覧のみ|内场办理中 · 只读|Office processing · Read only|Văn phòng đang xử lý · Chỉ xem
未対応 · 受付待ち|未接手 · 等待接收|Not started · Awaiting intake|Chưa xử lý · Chờ tiếp nhận
対応中|办理中|Processing|Đang xử lý
要修正|需要修改|Correction needed|Cần sửa
現場完了|现场已完成|Field work complete|Đã hoàn tất tại bãi
入力中 ·|录入中 ·|In progress ·|Đang nhập ·
品目|品目|Items|Mặt hàng
品目・重量|品目与重量|Items & weights|Mặt hàng và khối lượng
内場へ送る|送内场|Send to office|Gửi văn phòng
内場へ送信|送内场|Send to office|Gửi văn phòng
内場へ送信しますか？|确认送内场？|Send to office?|Gửi văn phòng?
内場の受付待ちに変更します。品目・重量・車両情報は保持されます。|转为等待内场接手，保留品目、重量和车辆信息。|Move to the office queue. Items, weights and vehicle details are retained.|Chuyển sang chờ văn phòng tiếp nhận. Giữ nguyên mặt hàng, khối lượng và thông tin xe.
内場への提出を取り下げますか？|确认撤回提交？|Withdraw submission?|Rút lại thông tin đã gửi?
提出を取り下げる|撤回提交|Withdraw submission|Rút lại thông tin đã gửi
内場の受付待ちを解除し、現場作業中に戻します。明細は削除されません。|取消等待内场接手，恢复现场作业状态。明细不会删除。|Remove from the office queue and resume field work. Recorded items are not deleted.|Rút khỏi hàng chờ văn phòng và tiếp tục làm tại bãi. Không xóa chi tiết đã nhập.
内場へ送信しました。|已送内场。|Sent to office.|Đã gửi văn phòng.
内場へ送りました。|已送内场。|Sent to office.|Đã gửi văn phòng.
提出を取り下げました。|已撤回提交。|Submission withdrawn.|Đã rút lại thông tin đã gửi.
キャンセル|取消|Cancel|Hủy
閉じる|关闭|Close|Đóng
戻る|返回|Back|Quay lại
← 作業一覧へ戻る|← 返回作业列表|← Back to work list|← Về danh sách công việc
← 作業中へ|← 返回作业中|← Back to active work|← Về công việc đang làm
取り消し|作废|Void|Hủy lượt xe
削除|删除|Delete|Xóa
削除する|删除|Delete|Xóa
確認|查看|View|Xem
修正|修改|Edit|Sửa
修正 ›|修改 ›|Edit ›|Sửa ›
変更 ›|更改 ›|Change ›|Đổi ›
修正あり|有修改|Edited|Đã sửa
明細を確認|查看明细|View details|Xem chi tiết
行をタップして修正|点选一行修改|Tap a row to edit|Chạm vào dòng để sửa
品目を入れる|录入品目|Add item|Thêm mặt hàng
＋ 品目を入れる|＋ 录入品目|＋ Add item|＋ Thêm mặt hàng
重量を入れる|录入重量|Enter weight|Nhập khối lượng
計量・修正履歴|计量与修改记录|Weighing & edits|Lịch sử cân và sửa
品目を選ぶ|选择品目|Choose item|Chọn mặt hàng
先に品目を選ぶ|请先选择品目|Choose an item first|Chọn mặt hàng trước
重量・数量を入れる|录入重量／数量|Enter weight / quantity|Nhập khối lượng / số lượng
原始重量|原始重量|Recorded weight|Khối lượng cân thực tế
数量|数量|Quantity|Số lượng
この重量を記録|保存重量|Save weight|Lưu khối lượng
この数量を記録|保存数量|Save quantity|Lưu số lượng
まだ品目はありません。|还没有品目。|No items yet.|Chưa có mặt hàng.
「品目を入れる」から始めます。|请点“录入品目”开始。|Start with “Add item”.|Bắt đầu bằng “Thêm mặt hàng”.
まだ記録がありません。|还没有记录。|No records yet.|Chưa có bản ghi.
新しい来場から始めます|请点“新来场”开始|Start with “New visit”|Bắt đầu bằng “Lượt xe mới”
内場へ送ると、ここに移ります|送内场后，会显示在这里|Sent visits appear here|Lượt xe đã gửi sẽ hiện ở đây
ここで離すと 内場へ送る|松手即送内场|Release here to send to office|Thả ở đây để gửi văn phòng
ここで離すと 現場へ戻す|松手即退回现场|Release here to return to field|Thả ở đây để trả về bãi
作業区と内場区の幅|作业区与内场区的宽度|Width of field and office areas|Độ rộng khu bãi và khu văn phòng
離すと この幅で固定|松手即固定此宽度|Release to keep this width|Thả tay để giữ độ rộng này
既定|默认|Default|Mặc định
タップして修正|点此修改|Tap to edit|Chạm để sửa
今回の計量|本次计量|Weighing|Lần cân
来場|来场|Visit|Lượt xe
番|号||
あと|还差|Remaining|Còn thiếu
項目|项|fields|mục
回目|次|reading|lần
件|条|records|bản ghi
完了|完成|Done|Hoàn tất
確認してください|请确认|Please check|Vui lòng kiểm tra
お知らせ|提示|Notice|Thông báo
通知を閉じる|关闭提示|Dismiss notice|Đóng thông báo
操作結果|操作结果|Action result|Kết quả thao tác
この操作はできません|无法执行此操作|Action unavailable|Không thể thực hiện thao tác này
内場へ送信できません|无法送内场|Cannot send to office|Không thể gửi văn phòng
確認して戻る|确认并返回|OK, go back|Đã hiểu, quay lại
車両情報を補う|补充车辆信息|Complete vehicle details|Bổ sung thông tin xe
車両情報を編集 ›|编辑车辆信息 ›|Edit vehicle details ›|Sửa thông tin xe ›
車両情報 · 閲覧のみ|车辆信息 · 只读|Vehicle details · Read only|Thông tin xe · Chỉ xem
車の特徴未入力|未录入车辆特征|No vehicle description|Chưa nhập đặc điểm xe
車牌の未入力項目|车牌缺失信息|Missing plate details|Thông tin biển số còn thiếu
車牌を補足|补全车牌|Complete plate|Bổ sung biển số
✓ 車牌情報 入力済み|✓ 车牌信息已录入|✓ Plate details entered|✓ Đã nhập đủ biển số
分かる項目から・後でも入力できます|先填已知内容，也可稍后补充|Enter what you know; complete later|Nhập thông tin đã biết; có thể bổ sung sau
現在は閲覧のみ|目前只读|Read only now|Hiện chỉ được xem
未入力の車牌情報は、そのまま内場へ引き継ぎます|缺失的车牌信息将交由内场继续补充|Missing plate details can be completed in the office|Văn phòng có thể bổ sung thông tin biển số còn thiếu
車牌|车牌|Licence plate|Biển số xe
地名|地区|Region|Địa danh
分類番号|分类号|Class code|Mã phân loại
かな|假名|Kana|Chữ kana
車号|车号|Plate number|Số biển xe
未入力|未录入|Not entered|Chưa nhập
地名を補う|补充地区|Add region|Bổ sung địa danh
分類番号を補う|补充分类号|Add class code|Bổ sung mã phân loại
かなを補う|补充假名|Add kana|Bổ sung chữ kana
車両の補足|补充车辆信息|Vehicle details|Thông tin xe
車号を入れて、新しい来場|输入车号，建新来场|Enter the vehicle number for a new visit|Nhập số xe để tạo lượt xe mới
車号を変更|修改车号|Change plate number|Đổi số biển xe
地名を選ぶ|选择地区|Choose region|Chọn địa danh
かなを選ぶ|选择假名|Choose kana|Chọn chữ kana
分類番号を入れる|输入分类号|Enter class code|Nhập mã phân loại
車の特徴を選ぶ|选择车辆特征|Vehicle description|Chọn đặc điểm xe
車の特徴|车辆特征|Vehicle description|Đặc điểm xe
入力を閉じる|关闭录入|Close entry|Đóng phần nhập
入力へ戻る|返回录入|Back to entry|Quay lại nhập
必須|必填|Required|Bắt buộc
必須 · 1〜4桁|必填 · 1～4位|Required · 1–4 digits|Bắt buộc · 1–4 chữ số
任意|选填|Optional|Không bắt buộc
選ぶ|选择|Choose|Chọn
ここから下は任意。分かるものだけ、タップで追加。|以下为选填，点选已知信息即可。|The fields below are optional. Add what you know.|Các mục dưới đây không bắt buộc. Chỉ nhập thông tin đã biết.
補足は後から変更できます|补充信息以后仍可修改|Details can be edited later|Có thể sửa thông tin sau
変更を保存|保存修改|Save changes|Lưu thay đổi
この車号で来場を作成|用这个车号建来场|Create visit with this number|Tạo lượt xe với số này
来場番号は作成時に発行|创建时分配来场编号|Visit number is assigned on creation|Số lượt được cấp khi tạo
一文字消す|删除一位|Delete one character|Xóa một ký tự
全部消す|全部清空|Clear all|Xóa hết
クリア|清空|Clear|Xóa hết
決定|确定|Confirm|Xác nhận
前へ|上一页|Previous|Trang trước
次へ|下一页|Next|Trang sau
車号の入力完了・候補を確認|车号输入完成，查看候选|Check matching plates|Xem biển số trùng
候補の確認は任意です。手入力のまま来場を作れます。|查看候选为可选操作，也可直接手动创建。|Checking matches is optional. You can continue manually.|Không bắt buộc xem biển số trùng. Có thể tiếp tục nhập thủ công.
同じ車号の候補はありません。そのまま入力を続けられます。|没有相同车号的候选，可继续录入。|No matching plate numbers. Continue entering details.|Không có số biển xe trùng. Tiếp tục nhập thông tin.
候補を閉じる|关闭候选|Close matches|Đóng danh sách trùng
選ばずに手入力を続ける|不选择，继续手动输入|Skip and enter manually|Bỏ qua và nhập thủ công
選択しても、来場はまだ作成されません。|选中候选不会立即创建来场。|Selecting a match does not create a visit yet.|Chọn biển số trùng chưa tạo lượt xe mới.
実際の車牌と一致するものを選んでください。未入力の項目は後から補えます。|请选择与实际车牌一致的候选，缺失信息可稍后补充。|Choose the actual matching plate. Missing details can be added later.|Chọn biển số đúng với xe thực tế. Có thể bổ sung phần còn thiếu sau.
このデモ内の車牌記録のみ・顧客管理には未接続|仅使用演示车牌记录，未连接客户系统|Demo plate records only; not connected to customer records|Chỉ dùng biển số mẫu; chưa kết nối hồ sơ khách hàng
記録を修正|修改记录|Edit record|Sửa bản ghi
修正へ戻る|返回修改|Back to edit|Quay lại sửa
正しい品目を選ぶ|选择正确品目|Choose correct item|Chọn mặt hàng đúng
変更前：|修改前：|Before:|Trước khi sửa:
正しい重量・数量|正确重量／数量|Correct weight / quantity|Khối lượng / số lượng đúng
修正後の重量|修改后重量|Corrected weight|Khối lượng sau khi sửa
変更前の内容は修正履歴に残ります。|修改前内容会保留在修改记录中。|The original values remain in the edit history.|Giá trị trước khi sửa được giữ trong lịch sử.
修正を保存|保存修改|Save correction|Lưu bản sửa
内場待ちのまま、修正ありと表示します。|仍保留内场等待状态，并标记已修改。|Keep the office-queue status and mark as edited.|Giữ trạng thái chờ văn phòng và đánh dấu đã sửa.
この1回の計量を修正します。|只修改这一次计量。|Edit this single weighing.|Chỉ sửa lần cân này.
削除履歴|删除记录|Deletion history|Lịch sử xóa
修正履歴|修改记录|Edit history|Lịch sử sửa
（削除）|（已删除）|(Deleted)|(Đã xóa)
商品分類|品目分类|Item categories|Nhóm mặt hàng
内場マスタ由来 · 62 品目の演示用スナップショット|内场目录快照 · 62个演示品目|Office catalog snapshot · 62 demo items|Danh mục văn phòng · 62 mặt hàng mẫu
実際のマスタとの自動連携は未接続です。|尚未连接实际品目主数据。|Not connected to the live item catalog.|Chưa kết nối danh mục mặt hàng thực tế.
メニュー|菜单|Menu|Trình đơn
メニューを開く|打开菜单|Open menu|Mở trình đơn
メニューを閉じる|关闭菜单|Close menu|Đóng trình đơn
外場|外场|Field|Ngoài bãi
内場|内场|Office|Văn phòng
作業連携システム|作业协同系统|Work coordination|Phối hợp công việc
画面プロトタイプ · 実接続なし|界面原型 · 未连接正式系统|Prototype · No live connection|Bản mẫu · Chưa kết nối thực tế
完了した来場|已完成来场|Completed visits|Lượt xe đã hoàn tất
表示カードのサイズ|卡片大小|Card size|Kích thước thẻ
小|小|Small|Nhỏ
中|中|Medium|Vừa
大|大|Large|Lớn
この端末に保存 · 変更すると配置を整えます|保存在本机，更改后重新排列|Saved on this device; changing size resets layout|Lưu trên thiết bị này; đổi cỡ sẽ sắp xếp lại
デモ設定|演示设置|Demo settings|Cài đặt bản mẫu
今日|今天|Today|Hôm nay
昨日|昨天|Yesterday|Hôm qua
期間指定|指定日期|Date range|Khoảng ngày
全期間|全部日期|All dates|Tất cả ngày
開始日|开始日期|From date|Từ ngày
終了日|结束日期|To date|Đến ngày
開始日と終了日を確認してください|请检查开始和结束日期|Check the date range|Kiểm tra khoảng ngày
車番・地名で絞り込み|按车号／地区筛选|Filter by plate / region|Lọc theo biển số / địa danh
車番・地名で絞り込み（任意）|车号／地区（可选）|Plate / region (optional)|Biển số / địa danh
条件に合う来場はありません。|没有符合条件的来场。|No matching visits.|Không có lượt xe phù hợp.
今日の完了した来場はまだありません。|今天还没有已完成来场。|No completed visits today.|Hôm nay chưa có lượt xe hoàn tất.
この期間の完了した来場はありません。|此日期范围内没有已完成来场。|No completed visits in this date range.|Không có lượt xe hoàn tất trong khoảng ngày này.
現場の品目・重量 ·|现场品目与重量 ·|Field items & weights ·|Mặt hàng và khối lượng tại bãi ·
車両情報を保存しました。|车辆信息已保存。|Vehicle details saved.|Đã lưu thông tin xe.
記録しました。|已保存记录。|Record saved.|Đã lưu bản ghi.
修正を保存しました。変更前の記録は履歴に残っています。|修改已保存，原记录保留在历史中。|Correction saved. Original values remain in history.|Đã lưu bản sửa. Giá trị cũ vẫn có trong lịch sử.
内場で対応を開始しました。外場は閲覧のみです。|内场已接手，外场仅可查看。|Office processing started. Field staff have read-only access.|Văn phòng đã tiếp nhận. Nhân viên ngoài bãi chỉ được xem.
修正へ戻しました。外場で編集できます。|已退回修改，外场可以编辑。|Returned for correction. Field staff can edit.|Đã trả lại để sửa. Nhân viên ngoài bãi có thể chỉnh sửa.
品目を削除しました。削除履歴に記録を残しました。|品目已删除，记录保留在删除历史中。|Item deleted. The deletion is recorded in history.|Đã xóa mặt hàng và lưu vào lịch sử xóa.
来場を取り消しました。記録と番号は保持しています。|来场已作废，保留记录和编号。|Visit voided. Records and number are retained.|Đã hủy lượt xe. Giữ lại bản ghi và số lượt.
通信がありません。未保存入力は保持されます。|连接中断，保留尚未保存的输入。|Offline. Unsaved input is retained.|Mất kết nối. Giữ lại dữ liệu chưa lưu.
通信断：入力を保持しました。接続回復後に確認してください。|连接中断，输入已保留。恢复连接后请确认。|Offline. Input retained. Check again after reconnecting.|Mất kết nối. Đã giữ dữ liệu nhập. Kiểm tra lại khi có kết nối.
通信断：変更はまだ保存されていません。入力は保持しています。|连接中断，修改尚未保存，输入已保留。|Offline. Changes are not saved; input is retained.|Mất kết nối. Chưa lưu thay đổi; dữ liệu nhập vẫn được giữ.
別の端末の更新を確認してください。入力は保持しています。|请检查其他设备的更新，输入已保留。|Check updates from another device. Input is retained.|Kiểm tra thay đổi từ thiết bị khác. Dữ liệu nhập vẫn được giữ.
別の端末で更新されています。自動上書きせず、現在の記録を確認してください。|其他设备已更新，请核对当前记录，不会自动覆盖。|Updated on another device. Check the current record; no automatic overwrite.|Thiết bị khác đã cập nhật. Kiểm tra bản ghi hiện tại; không tự động ghi đè.
通信・更新状態を確認してください。|请检查连接和更新状态。|Check connection and update status.|Kiểm tra kết nối và trạng thái cập nhật.
通信・更新状態を確認してください。入力内容は保持しています。|请检查连接和更新状态，输入已保留。|Check connection and updates. Input is retained.|Kiểm tra kết nối và cập nhật. Dữ liệu nhập vẫn được giữ.
通信・更新状態を確認してください。来場の状態は変更していません。|请检查连接和更新状态，来场状态未改变。|Check connection and updates. Visit status is unchanged.|Kiểm tra kết nối và cập nhật. Trạng thái lượt xe chưa thay đổi.
来場が更新されました。最新の状態を確認して、操作し直してください。|来场已更新，请核对最新状态后重新操作。|Visit updated. Check its latest status and try again.|Lượt xe đã được cập nhật. Kiểm tra trạng thái mới nhất rồi thử lại.
内場が未対応の来場だけ、提出を取り下げられます。|只有内场尚未接手的来场才能撤回提交。|Only visits not yet taken over by the office can be withdrawn.|Chỉ được rút lại lượt xe khi văn phòng chưa tiếp nhận.
品目と重量を1件以上記録してください。|请至少录入一项品目及重量。|Record at least one item and its weight.|Nhập ít nhất một mặt hàng cùng khối lượng.
商品マスタから品目を選択してください。|请从品目目录中选择。|Select an item from the catalog.|Chọn mặt hàng từ danh mục.
0 より大きい重量・数量を入力してください。|请输入大于0的重量／数量。|Enter a weight / quantity greater than zero.|Nhập khối lượng / số lượng lớn hơn 0.
車号を入力してください。|请输入车号。|Enter a plate number.|Nhập số biển xe.
車号は必須です。車でない場合は 0 を入れてください。|车号必填。步行或骑自行车来的，请输入 0。|A number is required. Enter 0 if there is no motor vehicle.|Bắt buộc nhập số xe. Nhập 0 nếu khách không đi bằng xe cơ giới.
正式単の処理中です。|正在办理正式订单。|Formal order processing is in progress.|Đang xử lý đơn chính thức.
正式単の処理中です。車両情報は変更できません。|正在办理正式订单，无法修改车辆信息。|Vehicle details cannot be changed during formal order processing.|Không thể sửa thông tin xe khi đang xử lý đơn chính thức.
内場対応中です。車両情報は閲覧のみです。|内场正在办理，车辆信息只读。|Office processing. Vehicle details are read only.|Văn phòng đang xử lý. Chỉ được xem thông tin xe.
正式単の処理中です。更正方法は旧注文コアとの連携確認待ちです。|正在办理正式订单，后续更正方式待与现有订单系统确认。|Formal order in progress. Correction handling awaits integration with the existing order system.|Đang xử lý đơn chính thức. Cách sửa đang chờ xác nhận với hệ thống đơn hiện có.
正式単・完了状態を確認してください。この操作はできません。|请检查正式订单或完成状态，无法执行此操作。|Check formal-order or completion status. This action is unavailable.|Kiểm tra trạng thái đơn chính thức hoặc hoàn tất. Không thể thực hiện thao tác này.
この来場は送信できません。内場の対応状態を確認してください。|无法发送此来场，请检查内场办理状态。|Cannot send this visit. Check office processing status.|Không thể gửi lượt xe này. Kiểm tra trạng thái xử lý của văn phòng.
来場取消の確認|确认作废来场|Confirm void visit|Xác nhận hủy lượt xe
削除の確認|确认删除|Confirm deletion|Xác nhận xóa
この来場を取り消しますか？|确认作废此来场？|Void this visit?|Hủy lượt xe này?
来場を取り消す|作废来场|Void visit|Hủy lượt xe
作業一覧から取り除きます。記録と来場番号は保持されます。正式注文・付款の取消ではありません。|从作业列表移除，保留记录和来场编号。这不会取消正式订单或付款。|Remove from the work list, retaining records and visit number. This does not cancel formal orders or payments.|Xóa khỏi danh sách công việc nhưng giữ bản ghi và số lượt. Không hủy đơn chính thức hoặc khoản thanh toán.
この来場は作業一覧から外されています。|此来场已从作业列表移除。|This visit was removed from the work list.|Lượt xe này đã bị xóa khỏi danh sách công việc.
移動先を確認してください。|请检查目标区域。|Check the destination.|Kiểm tra vùng đích.
操作画面が切り替わりました。確認し直してください。|操作角色已切换，请重新确认。|The operating role changed. Confirm again.|Vai trò thao tác đã đổi. Vui lòng xác nhận lại.
来場が見つかりません。作業一覧を確認してください。|找不到此来场，请检查作业列表。|Visit not found. Check the work list.|Không tìm thấy lượt xe. Kiểm tra danh sách công việc.
内場待ちの来場を内場で選んでください。|请在内场选择待办理的来场。|Select a waiting visit in the office view.|Chọn lượt xe đang chờ trong màn hình văn phòng.
対応中の来場だけ修正へ戻せます。|只有正在办理的来场才能退回修改。|Only a visit being processed can be returned for correction.|Chỉ có thể trả lại để sửa lượt xe đang được xử lý.
不明な操作です。|未知操作。|Unknown action.|Thao tác không xác định.
本|个|pcs|cái
色|颜色|Colour|Màu
車種|车型|Vehicle type|Loại xe
選択中|已选择|Selected|Đã chọn
白|白色|White|Trắng
銀|银色|Silver|Bạc
黒|黑色|Black|Đen
青|蓝色|Blue|Xanh dương
赤|红色|Red|Đỏ
緑|绿色|Green|Xanh lá
黄|黄色|Yellow|Vàng
トラック|货车|Truck|Xe tải
軽トラック|轻型小货车|Kei pickup|Xe tải nhỏ kei
軽バン|轻型小面包车|Kei van|Xe van nhỏ kei
軽乗用車|轻型小客车|Kei passenger car|Xe con nhỏ kei
大型バン|大型面包车|Large van|Xe van lớn
乗用車|普通乘用车|Passenger car|Xe con
バン|面包车|Van|Xe van
軽・乗用・バン|轻型车／客车／面包车|Kei, cars & vans|Xe kei, xe con và xe van
平ボディ・トラック|平板货车|Flatbed trucks|Xe tải thùng lửng
2t平ボディ|2吨平板货车|2t flatbed|Xe tải thùng lửng 2 tấn
4t平ボディ|4吨平板货车|4t flatbed|Xe tải thùng lửng 4 tấn
10t平ボディ|10吨平板货车|10t flatbed|Xe tải thùng lửng 10 tấn
ダンプ|翻斗车|Dump truck|Xe ben
2tダンプ|2吨翻斗车|2t dump truck|Xe ben 2 tấn
4tダンプ|4吨翻斗车|4t dump truck|Xe ben 4 tấn
10tダンプ|10吨翻斗车|10t dump truck|Xe ben 10 tấn
白いトラック・入口側|白色货车·入口侧|White truck · Entrance|Xe tải trắng · Phía lối vào
白いトラック・出口側|白色货车·出口侧|White truck · Exit|Xe tải trắng · Phía lối ra
赤い軽トラック・奥側|红色轻型货车·里侧|Red kei pickup · Rear|Xe tải nhỏ kei màu đỏ · Phía trong
新規|新建|New|Mới
入力中|录入中|In progress|Đang nhập
内場から|内场退回|From office|Từ văn phòng
言語|语言|Language|Ngôn ngữ
入力中の内容はそのまま残ります。|正在输入的内容会保留。|What you are entering stays as it is.|Nội dung đang nhập được giữ nguyên.
数字キー|数字键|Number keys|Phím số
小数点|小数点|Decimal point|Dấu thập phân
ナンバー|车牌|Plate|Biển số
車号 未入力|车号未输入|No plate number|Chưa nhập số xe
車号を入れる|输入车号|Enter plate number|Nhập số xe
（入力中）|（输入中）| (editing)| (đang nhập)
内場手続きの段階|内场办理步骤|Office steps|Các bước văn phòng
（済）|（已完成）| (done)| (xong)
現場記録|现场记录|Field records|Hồ sơ tại bãi
精算|结算|Settlement|Thanh toán
本人確認|身份核验|ID check|Xác minh danh tính
明細確認|核对明细|Review details|Kiểm tra chi tiết
作業一覧|作业列表|Work list|Danh sách công việc
作業一覧へ戻る|返回作业列表|Back to work list|Về danh sách công việc
合計|合计|Total|Tổng
操作|操作|Actions|Thao tác
区分|分类|Category|Phân loại
今回の来場|本次来场|This visit|Lượt xe này
回の計量|次计量|readings|lần cân
計量|计量|Readings|Lần cân
記録あり|已有记录|Recorded|Đã ghi
回|次|times|lần
記録者：|记录人：|Recorded by:|Người ghi:
変更前|修改前|Before|Trước
変更後|修改后|After|Sau
を修正|修改|edit|sửa
を確認|查看|view|xem
車両情報を編集|编辑车辆信息|Edit vehicle details|Sửa thông tin xe
地名 を入力|输入地名|Enter region|Nhập địa danh
分類番号 を入力|输入分类号码|Enter class number|Nhập số phân loại
かな を入力|输入假名|Enter kana|Nhập kana
車牌情報 入力済み|车牌信息已录入|Plate details entered|Đã nhập đủ biển số
車号がなくても内場へ送れます|没有车号也能送内场|Can be sent to the office without a plate number|Có thể gửi văn phòng khi chưa có số xe
明細の確認と計量・修正履歴は見られます。|可以查看明细和计量与修改记录。|You can still view the details and the weighing & edit history.|Vẫn xem được chi tiết và lịch sử cân, sửa.
修正する回を選んでください|请选择要修改的那一次|Choose the reading to edit|Chọn lần cân cần sửa
確認する回を選んでください|请选择要查看的那一次|Choose the reading to view|Chọn lần cân cần xem
タップで回を選ぶ|点选查看第几次|Tap to choose which reading|Chạm để chọn lần cân nào
閲覧のみ|只读|Read only|Chỉ xem
品目を変える|更换品目|Change item|Đổi mặt hàng
数量を入れる|录入数量|Enter quantity|Nhập số lượng
記録すると合計|记录后合计|Total after saving|Tổng sau khi lưu
削除・修正の履歴|删除与修改记录|Deletion & edit history|Lịch sử xóa và sửa
削除・修正はまだありません。|还没有删除或修改。|No deletions or edits yet.|Chưa có lần xóa hoặc sửa nào.
計量が 1 回の品目は直接修正|只计量一次的品目可直接修改|Items weighed once: edit directly|Mặt hàng cân một lần: sửa trực tiếp
2 回以上は何回目かを選んで修正|计量两次以上时先选择第几次再修改|Weighed twice or more: choose the reading to edit|Cân từ hai lần: chọn lần cần sửa
計量が 1 回の品目は直接修正 · 2 回以上は何回目かを選んで修正|只计量一次的品目可直接修改 · 计量两次以上时先选择第几次再修改|Items weighed once: edit directly · Weighed twice or more: choose the reading to edit|Mặt hàng cân một lần: sửa trực tiếp · Cân từ hai lần: chọn lần cần sửa
日本語|||
中文|||
English|||
Tiếng Việt|||
車牌候補|车牌候选|Plate candidates|Biển số gợi ý
この車牌を使う|使用此车牌|Use this plate|Dùng biển số này
すべて入力済み|已全部填写|All fields filled|Đã nhập đủ
どれも違う|都不是|None of these|Không cái nào đúng
だけで続けます。|就用此号继续。|only — continue with it.|— chỉ tiếp tục với số này.
ほかの項目は後から補えます。|其他项目可以之后补充。|Other fields can be added later.|Các mục khác có thể bổ sung sau.
車号は後から入れられます（印刷の前に必要）|车号可以之后再填（打印前必须填写）|The plate number can be added later (required before printing)|Có thể nhập số xe sau (bắt buộc trước khi in)
車号と車牌|车号与车牌|Number and plate|Số xe và biển số
1〜4桁|1〜4位|1–4 digits|1–4 chữ số
印刷の前に必要|打印前必填|Needed to print|Cần trước khi in
1〜4桁 · 印刷の前に必要|1〜4位 · 打印前必填|1–4 digits · Needed to print|1–4 chữ số · Cần trước khi in
地方|地区|Region|Vùng
よく来る地名から並べています|按常来的地名排列|Most frequent place names first|Địa danh hay đến được xếp trước
五十音表と同じ並び|与五十音图顺序相同|Same order as the kana chart|Theo thứ tự bảng kana
分類番号のキー|分类编号按键|Class number keys|Phím số phân loại
数字|数字|Digits|Chữ số
英字|字母|Letters|Chữ cái
元の特徴文|原特征描述|Original description|Mô tả gốc
タグを選んでも消えません|选择标签也不会删除|Kept when tags are chosen|Không mất khi chọn thẻ
元の特徴文 · タグを選んでも消えません|原特征描述 · 选择标签也不会删除|Original description · Kept when tags are chosen|Mô tả gốc · Không mất khi chọn thẻ
自由に書けます（任意）|可自由填写（选填）|Free text (optional)|Ghi tự do (không bắt buộc)
車号なしで作成|不填车号直接创建|Create without number|Tạo không có số xe
候補を確認|查看候选|Check candidates|Xem gợi ý
地元・東京|本地·东京|Local & Tokyo|Địa phương & Tokyo
北海道・東北|北海道·东北|Hokkaido & Tohoku|Hokkaido & Tohoku
関東|关东|Kanto|Kanto
中部|中部|Chubu|Chubu
近畿|近畿|Kinki|Kinki
中国・四国|中国·四国|Chugoku & Shikoku|Chugoku & Shikoku
九州・沖縄|九州·冲绳|Kyushu & Okinawa|Kyushu & Okinawa
新しい来場を作る（この画面は途中のまま残る）|新来场（本页面保持原样）|New visit (this screen is kept as it is)|Tạo lượt xe mới (màn hình này được giữ nguyên)
作業途中|暂停中|Paused|Đang tạm dừng
候補未確認|候选未确认|Plate candidates not checked|Chưa xem biển số gợi ý
`;
export const messages=Object.fromEntries(rows.trim().split('\n').map(line=>{const [ja,zh,en,vi]=line.split('|');return [ja,{zh:zh||ja,en:en||ja,vi:vi||ja}]}));
// “番” is a suffix in Japanese/Chinese only; empty values are intentional.
messages['番']={zh:'号',en:'',vi:''};

const catalogRows = `
鉄類|铁类|Iron & steel|Sắt thép
雑品類|杂品类|Mixed scrap|Phế liệu hỗn hợp
銅類|铜类|Copper|Đồng
線類|线缆类|Cables|Dây cáp
真鍮類|黄铜类|Brass|Đồng thau
アルミ|铝类|Aluminium|Nhôm
タイヤ|轮胎|Tyres|Lốp xe
ステンレス|不锈钢|Stainless steel|Thép không gỉ
砲金類|青铜类|Bronze|Đồng thanh
モーター|电机|Motors|Động cơ điện
バッテリー|蓄电池|Batteries|Ắc quy
パイプ管類|管材|Pipes|Ống
鉄くず|废铁|Scrap iron|Sắt phế liệu
鉄ガス切材|气割铁料|Steel for torch cutting|Sắt thép cần cắt bằng khí
H鋼|H型钢|H-beams|Thép hình H
鉄くず（コイル）|废铁（卷材）|Scrap steel coils|Thép cuộn phế liệu
長尺|长料|Long steel scrap|Sắt thép dài
鉄くず（いっとかん）|废铁（18升方桶）|Scrap 18-litre cans|Thùng sắt 18 lít phế liệu
鉛|铅|Lead|Chì
丹入|丹入（品目名待核对）|丹入 (name pending review)|丹入 (tên cần xác nhận)
タンク|罐体|Tanks|Bồn chứa
上雑品|高等级杂品|High-grade mixed scrap|Phế liệu hỗn hợp loại cao
給湯器|热水器|Water heaters|Máy nước nóng
工業上雑品|高等级工业杂品|High-grade industrial scrap|Phế liệu công nghiệp loại cao
工業雑品A|工业杂品A|Industrial scrap A|Phế liệu công nghiệp A
工業雑品B|工业杂品B|Industrial scrap B|Phế liệu công nghiệp B
ブレーカー（付物あり）|断路器（带附着物）|Circuit breakers with attachments|Cầu dao có bộ phận kèm theo
ブレーカー（付物なし）|断路器（无附着物）|Circuit breakers without attachments|Cầu dao không có bộ phận kèm theo
ガスメーター|燃气表|Gas meters|Đồng hồ khí gas
電動工具|电动工具|Power tools|Dụng cụ điện
プラスチック雑品|塑料杂品|Mixed plastic scrap|Phế liệu nhựa hỗn hợp
ピカ銅|光亮铜|Bright copper|Đồng sáng
銅A|铜A|Copper A|Đồng A
銅B|铜B|Copper B|Đồng B
銅C（付物ある）|铜C（带附着物）|Copper C with attachments|Đồng C có bộ phận kèm theo
赤釜|赤釜（品目名待核对）|赤釜 (name pending review)|赤釜 (tên cần xác nhận)
銅ジエーター|铜散热器|Copper radiators|Két tản nhiệt bằng đồng
F線（VA線）|F线（VA线）|F cable (VA cable)|Dây F (dây VA)
雑線A|杂线A|Mixed wire A|Dây điện hỗn hợp A
雑線B|杂线B|Mixed wire B|Dây điện hỗn hợp B
雑線（銅率：70%）|杂线（含铜70%）|Mixed wire (70% copper)|Dây hỗn hợp (70% đồng)
雑線（銅率：50%）|杂线（含铜50%）|Mixed wire (50% copper)|Dây hỗn hợp (50% đồng)
一本線（銅率：80%以上）|单芯线（含铜80%以上）|Single-core wire (80%+ copper)|Dây một lõi (đồng từ 80%)
三本線（銅率：60%以上）|三芯线（含铜60%以上）|Three-core wire (60%+ copper)|Dây ba lõi (đồng từ 60%)
家電線|家电线|Appliance cables|Dây điện đồ gia dụng
真鍮A（付物無）|黄铜A（无附着物）|Brass A without attachments|Đồng thau A không có bộ phận kèm theo
真鍮B（付物有）|黄铜B（带附着物）|Brass B with attachments|Đồng thau B có bộ phận kèm theo
真鍮C（付物有）|黄铜C（带附着物）|Brass C with attachments|Đồng thau C có bộ phận kèm theo
アルミサッシ|铝窗框|Aluminium window frames|Khung cửa nhôm
アルミガラA（付物無）|铸铝A（无附着物）|Cast aluminium A without attachments|Nhôm đúc A không có bộ phận kèm theo
アルミガラB（付物有）|铸铝B（带附着物）|Cast aluminium B with attachments|Nhôm đúc B có bộ phận kèm theo
アルミ雑品|铝杂品|Mixed aluminium scrap|Phế liệu nhôm hỗn hợp
アルミホイール|铝轮毂|Aluminium wheels|Mâm nhôm
アルミ缶|铝罐|Aluminium cans|Lon nhôm
タイヤ小（12-13インチ）|小轮胎（12–13英寸）|Small tyres (12–13 inch)|Lốp nhỏ (12–13 inch)
タイヤ大（16-17インチ）|大轮胎（16–17英寸）|Large tyres (16–17 inch)|Lốp lớn (16–17 inch)
タイヤ小（14-15インチ）|小轮胎（14–15英寸）|Small tyres (14–15 inch)|Lốp nhỏ (14–15 inch)
タイヤ小（18インチ以上）|小轮胎（18英寸以上）|Small tyres (18+ inch)|Lốp nhỏ (từ 18 inch)
ステンレスA（付物無）|不锈钢A（无附着物）|Stainless steel A without attachments|Thép không gỉ A không có bộ phận kèm theo
ステンレスB（付物有）|不锈钢B（带附着物）|Stainless steel B with attachments|Thép không gỉ B có bộ phận kèm theo
砲金|青铜|Bronze|Đồng thanh
砲金（付物アリ）|青铜（带附着物）|Bronze with attachments|Đồng thanh có bộ phận kèm theo
メッキ砲金|镀层青铜|Plated bronze|Đồng thanh mạ
モーターA|电机A|Motor A|Động cơ điện A
モーターB|电机B|Motor B|Động cơ điện B
モーターC|电机C|Motor C|Động cơ điện C
バッテリーA|蓄电池A|Battery A|Ắc quy A
バッテリーB|蓄电池B|Battery B|Ắc quy B
エアコンパイプ|空调管|Air-conditioner pipes|Ống điều hòa
プラスチック皮パイプ|塑料包覆管|Plastic-coated pipes|Ống bọc nhựa
合金|合金|Alloy|Hợp kim
解体ステンレス|拆解不锈钢|Dismantled stainless steel|Thép không gỉ tháo dỡ
基板A|电路板A|Circuit boards A|Bo mạch A
基板B|电路板B|Circuit boards B|Bo mạch B
`;
for (const row of catalogRows.trim().split('\n')) {
  const [ja,zh,en,vi] = row.split('|');
  messages[ja] = { zh,en,vi };
}

const supplemental = `
本機デモ：記録はこのタブだけに保存します。|本机演示：记录仅保存在此标签页。|Local demo: records are saved only for this tab.|Bản thử trên máy: chỉ lưu bản ghi cho thẻ này.
本機デモ：このタブの記録を保存しました。注文システムには送信していません。|本机演示：此标签页记录已保存，未发送到订单系统。|Local demo: this tab is saved; nothing was sent to the order system.|Bản thử trên máy: đã lưu thẻ này, chưa gửi tới hệ thống đơn hàng.
本機保存中：このタブを閉じないでください。|正在保存到本机，请勿关闭此标签页。|Saving locally: do not close this tab.|Đang lưu trên máy: đừng đóng thẻ này.
本機保存を確認できません。入力は画面に保持しています。再読み込みしないでください。|无法确认本机保存。输入仍保留在页面，请勿刷新。|Local save is unconfirmed. Input remains on screen; do not reload.|Chưa xác nhận lưu trên máy. Dữ liệu vẫn ở màn hình; đừng tải lại.
未保存の車両情報・修正画面は復元対象外です。|未保存的车辆资料及修改弹窗不在恢复范围内。|Unsaved vehicle details and correction dialogs are not restored.|Không khôi phục thông tin xe chưa lưu và hộp thoại chỉnh sửa.
復元した内場処理中の来場は閲覧のみです。取引状態は復元していません。|恢复的内场处理中来场仅供查看，未恢复交易状态。|Restored office-held arrivals are read-only; transaction state was not restored.|Lượt đến đang xử lý nội bộ được khôi phục chỉ để xem; chưa khôi phục trạng thái giao dịch.
候補を使わず新規入力|不使用候选，另行录入|Enter a different plate|Nhập biển số khác
候補を使わず、新しい来場として作成します。|不用候选，按现在输入的内容建来场。|Create a new visit using the current entry, without a saved plate.|Tạo lượt xe mới theo thông tin đang nhập, không dùng biển số đã lưu.
同じ車号の記録があれば、作成前に車牌を確認します。|如有同号记录，创建前先核对车牌。|If saved plates have this number, review them before creating the visit.|Nếu có biển số đã lưu có cùng dãy số, hãy kiểm tra trước khi tạo lượt xe.
番号を発行できません。入力は保持しています。|无法分配编号，输入已保留。|Cannot assign a visit number. Input is retained.|Không thể cấp số lượt xe. Dữ liệu nhập vẫn được giữ.
来場番号の保存値を確認してください。|请检查已保存的来场编号。|Check the stored visit sequence.|Kiểm tra số lượt xe đã lưu.
来場番号を発行できません。|无法分配来场编号。|Cannot assign a visit number.|Không thể cấp số lượt xe.
1件は直接修正|单次计量可直接修改|Single reading: edit directly|Một lần cân: sửa trực tiếp
複数ある品目だけ計量を選択|多次计量需选择具体记录|Multiple readings: select one|Nhiều lần cân: chọn lần cần sửa
内場対応中です。外場は閲覧のみです。|内场正在办理，外场仅可查看。|Office processing. Field staff can only view.|Văn phòng đang xử lý. Nhân viên ngoài bãi chỉ được xem.
提出済み・手続き開始済みの来場は取り消せません。|已提交或已开始办理的来场不能作废。|A submitted or processing visit cannot be voided.|Không thể hủy lượt xe đã gửi hoặc đang xử lý.
明細が更新されました。確認し直してください。|明细已更新，请重新核对。|Details updated. Please check again.|Chi tiết đã cập nhật. Vui lòng kiểm tra lại.
記録が更新されました。現在の記録を開き直してください。|记录已更新，请重新打开当前记录。|Record updated. Reopen the current record.|Bản ghi đã cập nhật. Mở lại bản ghi hiện tại.
対象の計量が見つかりません。|未找到该次计量。|Weighing not found.|Không tìm thấy lần cân này.
0 より大きい重量を入力してください。|请输入大于0的重量。|Enter a weight greater than zero.|Nhập khối lượng lớn hơn 0.
記録が更新されました。現在の明細を確認してください。|记录已更新，请核对当前明细。|Record updated. Check the current details.|Bản ghi đã cập nhật. Kiểm tra chi tiết hiện tại.
対象の品目が見つかりません。|未找到该品目。|Item not found.|Không tìm thấy mặt hàng này.
の車牌候補|的车牌候选|matching plates|biển số trùng
車牌だけを反映しました。今回の来場は新しく作成します。|已填入车牌信息，本次来场仍会单独新建。|Plate details copied. This will be a separate new visit.|Đã điền thông tin biển số. Sẽ tạo một lượt xe mới riêng biệt.
同じ車号が|相同车号有|Matching plate numbers:|Số biển xe trùng:
件あります。今回の来場として別に作成します。|条，本次来场仍将单独创建。|found. A separate visit will be created.|lượt. Sẽ tạo một lượt xe riêng.
· 任意|· 选填|· Optional|· Không bắt buộc
前の一覧|上一页|Previous page|Trang trước
次の一覧|下一页|Next page|Trang sau
選択を解除|清除选择|Clear selection|Bỏ chọn
例 300|例如 300|e.g. 300|Ví dụ: 300
番号をタップして選択|点选分类号|Tap a class code|Chạm để chọn mã phân loại
分類番号の英字|分类号字母|Class-code letters|Chữ cái trong mã phân loại
すべて消す|全部清空|Clear all|Xóa hết
1文字消す|删除一位|Delete one character|Xóa một ký tự
選択後に保存・キャンセルで変更なし|选好后保存；取消则不更改|Save after choosing; cancel keeps the original|Chọn xong rồi lưu; hủy để giữ nguyên
保存して戻る|保存并返回|Save & back|Lưu và quay lại
車号だけで始められます|只填车号即可开始|Only the plate number is required|Chỉ cần nhập số biển xe
この車号で来場を作る|用这个车号建来场|Create visit with this number|Tạo lượt xe với số này
任意の補足|补充信息（选填）|Optional details|Thông tin bổ sung không bắt buộc
入力画面へ戻る|返回录入页面|Back to entry|Quay lại nhập
残り|剩余|Remaining|Còn lại
品目・全|品目，共|items; total|mặt hàng; tổng
品目を見る|查看品目|View items|Xem mặt hàng
品目　⌄|品目　⌄|items　⌄|mặt hàng　⌄
内場で品目・重量を記録|内场录入品目与重量|Office item / weight entry|Nhập mặt hàng / khối lượng tại văn phòng
内場入力値|内场录入值|Office value|Giá trị nhập tại văn phòng
この来場に追加します。入力者：|将添加到本次来场。录入人：|Add to this visit. Recorded by:|Thêm vào lượt xe này. Người nhập:
正式単の処理中です。更正方法は連携確認待ちです。|正在办理正式订单，后续更正方式待核对接口。|Formal order in progress. Correction integration is pending.|Đang xử lý đơn chính thức. Chờ xác nhận cách sửa qua hệ thống.
分類から商品を選んでください。|请按分类选择品目。|Choose an item from a category.|Chọn mặt hàng theo nhóm.
品目と入力値を確認して記録してください。|请核对品目及输入值后保存。|Check the item and value before saving.|Kiểm tra mặt hàng và giá trị trước khi lưu.
この内容を記録|保存记录|Save record|Lưu bản ghi
作業中の来場はありません|没有正在作业的来场|No active visits|Không có lượt xe đang xử lý
来場の完了演示|来场完成演示|Visit completion demo|Mô phỏng hoàn tất lượt xe
現場完了 · 記録は残ります|现场完成 · 保留记录|Field work complete · Records retained|Hoàn tất tại bãi · Giữ lại bản ghi
全単印刷完了の模擬です。実際の印刷・入出金は発生していません。|仅模拟全部单据打印完成，没有实际打印或收付款。|Simulated completion of all printing. No real printing or payments.|Chỉ mô phỏng đã in đủ phiếu. Không in hay thu chi thực tế.
内場の手続きを続ける|继续内场办理|Continue office processing|Tiếp tục xử lý tại văn phòng
完了記録を見る|查看已完成记录|View completed records|Xem bản ghi đã hoàn tất
レビュー用の画面切替 · 実際の社員権限ではありません|演示角色切换 · 不代表真实员工权限|Demo role switch · Not real staff permissions|Đổi vai trò bản mẫu · Không phải quyền nhân viên thực tế
外場画面を確認|查看外场界面|View field screen|Xem màn hình ngoài bãi
内場画面を確認|查看内场界面|View office screen|Xem màn hình văn phòng
例外シナリオ|异常场景|Exception scenarios|Tình huống lỗi
通常の現場画面には表示しない演示用設定です。|仅供演示，正常作业页面不显示。|Demo settings, hidden in normal field work.|Cài đặt bản mẫu, không hiện khi làm việc bình thường.
通信断|连接中断|Offline|Mất kết nối
同じ項目の編集競合|同一项的编辑冲突|Conflicting edits|Xung đột chỉnh sửa
印刷失敗／結果不明|打印失败／结果不明|Print failed / result unknown|In lỗi / chưa rõ kết quả
すべてブラウザ内の演示。注文・顧客・支払・印刷設備に送信しません。|全部为浏览器内演示，不发送至订单、客户、付款或打印系统。|Browser-only demo. Nothing is sent to order, customer, payment or printing systems.|Chỉ mô phỏng trong trình duyệt. Không gửi đến hệ thống đơn hàng, khách hàng, thanh toán hay máy in.
全て模擬・実接続なし|全部为模拟 · 未连接正式系统
現場記録・採用値|现场记录与采用值
精算内容の確認|核对结算内容
顧客の本人確認|客户身份核验
署名|签名
明細・備考の確認|核对明细与备注
正式単・印刷|正式单据与打印
付款|付款
修正へ戻す|退回修改
精算・顧客手続きへ →|结算与客户办理 →
対応を開始|开始办理
内場だけに表示する精算見本|仅内场可见的结算示例
単価はすべて架空の初期値 ¥100。既存商品価格とは無関係です。|所有单价均为虚构初始值100日元，与现有品目价格无关。
採用値|采用值
模擬単価|模拟单价
演示小計 ¥|演示小计 ¥
見本は行ごとに整数円へ四捨五入。税・控除・正式な端数処理・分単金額は未接続で、確定金額ではありません。|示例按行四舍五入到整数日元。税费、扣除、正式舍入和分单金额尚未接入，不是最终金额。
顧客確認を開始 →|开始客户核验 →
通信断・競合を解除してから進んでください。模擬手続きは停止中です。|请先解除断网或编辑冲突，模拟办理已暂停。
回の合計|次合计|readings total|lần cân cộng lại
正式単・印刷へ|正式单据与打印
付款へ|进入付款
現場の原始値|现场原始值
内場の採用値|内场采用值
← 品目・重量へ|← 返回品目与重量
精算内容へ →|进入结算内容 →
OCR お客様画面の模擬|客户OCR界面模拟
本人確認書類を確認|核对身份证件
実際のカメラ・本人確認サービスは使用しません。|不调用真实摄像头或身份核验服务。
デモ顧客 A|演示客户A
架空の本人情報 · 照合済み（模擬）|虚构身份信息 · 已核对（模拟）
OCR 読取成功を再現|模拟OCR识别成功
← 採用値へ|← 返回采用值
署名へ →|进入签名 →
デモ：読取をスキップ →|演示：跳过识别 →
本人情報・署名の確認|核对身份信息与签名
デモ顧客 A ／ この来場の模擬署名です。生体情報は取得しません。|演示客户A／本次来场的模拟签名，不采集生物识别信息。
デモ署名済み ✓|模拟签名完成 ✓
ここに署名欄が表示されます|此处显示签名栏
デモ署名を完了 →|完成模拟签名 →
同名義の複数単への署名再利用・署名時点は旧核心との照合待ち。|同名义多单复用签名及签名时点，待与现有订单核心核对。
お客様に明細・備考を表示|向客户显示明细与备注
備考（この演示内のみ）|备注（仅限本次演示）
お客様と紙面へ表示する備考|向客户及打印单据显示的备注
金額・税・控除の計算は未接続です。実際の取引金額は生成しません。|金额、税费及扣除计算尚未接入，不生成实际交易金额。
お客様が明細を確認（模擬）→|客户确认明细（模拟）→
署名再利用は目標フロー。以下は紙を出さない印刷シミュレーションです。|签名复用是待实现流程，以下只模拟打印，不输出纸张。
印刷成功（模擬）|打印成功（模拟）
印刷待ち|等待打印
付款済み（模擬）|已付款（模拟）
未付款|未付款
備考：|备注：
なし|无|None|Không có
印刷済み|已打印
印刷成功を再現|模拟打印成功
＋ 同名義の追加単|＋ 同名义追加单据
この来場の分単を終了|结束本次来场分单
付款へ →|进入付款 →
暫定演示：分単終了＋全単印刷で現場完了。完了時点の変更は確認待ち。第一単の付款前でも追加単を演示できます。|暂定演示：结束分单且全部单据打印后，现场作业完成。最终完成时点待确认。首单付款前也可模拟追加单据。
単ごとに付款|按单付款
実際の送金・現金・帳簿更新は行いません。|不进行实际转账、现金收付或账簿更新。
先に印刷してください|请先打印
模擬付款済み ✓|模拟付款完成 ✓
この単の付款を再現|模拟本单付款
← 印刷・追加単へ|← 返回打印与追加单据
内場一覧へ|返回内场列表
この来場の内場手続き・正式単を開く →|打开本次来场的内场办理与正式单据 →
OCR 起動は演示です。顧客データは送信しません。|OCR启动仅为演示，不发送客户数据。
先に顧客確認を開始してください。|请先开始客户核验。
同名義・追加単|同名义追加单据
個人名義|个人名义
追加単の実接続は旧コア確認待ちです。|追加单据的实际接入待现有订单核心确认。
実際の確定点は旧コア確認待ちです。|实际确认时点待现有订单核心核对。
通信状態と顧客確認を確認してください。|请检查连接状态及客户核验。
印刷結果が不明です。元の単の記録を照会してください。|打印结果不明，请查询原单据记录。
印刷成功は演示です。実機判定は未検証。|打印成功仅为演示，未验证真实打印机结果。
模擬付款です。実際の入出金は発生しません。|仅模拟付款，不发生实际收付款。
通信状態を確認してください。|请检查连接状态。|Check the connection.|Kiểm tra kết nối.
作業中へ|返回作业中|Back to active work|Về công việc đang làm
役割|角色|Role|Vai trò
デモ専用|仅演示|Demo only|Chỉ bản mẫu
デモ専用 役割切替|仅演示 · 角色切换|Demo only · Role switch|Chỉ bản mẫu · Đổi vai trò
例外シナリオ（デモ専用）|异常场景（仅演示）|Exception scenarios (demo only)|Tình huống lỗi (chỉ bản mẫu)
期間|期间|Period|Khoảng thời gian
表示中の役割|当前角色|Showing role|Vai trò đang xem
完了した来場の一覧|已完成来场列表|List of completed visits|Danh sách lượt xe đã hoàn tất
現場の品目・重量|现场品目与重量|Field items & weights|Mặt hàng và khối lượng tại bãi
この来場の内場手続き・正式単を開く|打开本次来场的内场办理与正式单|Open office processing and slips for this visit|Mở thủ tục văn phòng và phiếu chính thức của lượt xe này
品目・重量へ|返回品目与重量
採用値へ|返回采用值
精算内容へ|进入结算内容
本人確認へ|返回身份核对
署名へ|进入签名
明細確認へ|返回明细确认
印刷・追加単へ|返回打印与追加单据
印刷結果 確認待ち|打印结果 待确认
精算・顧客手続きへ|进入结算与客户手续
品目を選んでから入力します|先选品目再录入
対応を開始する前でも、内場で品目・重量を記録できます。|开始办理前，内场也可以记录品目与重量。
入力者|录入人
現場記録と採用値|现场记录与采用值
顧客確認後は採用値を変更できません。|客户确认后不能再修改采用值。
採用値は顧客確認まで変更できます。|客户确认前可以修改采用值。
精算見本|结算示例
見本額|示例金额
演示小計|演示小计
確定金額ではありません|不是确定金额
顧客確認を開始|开始客户确认
本人確認書類の見本図（架空）|身份证件示意图（虚构）
見本|示例
読取済み（模擬）|已读取（模拟）
読取結果|读取结果
氏名以外の本人情報は、この模擬では表示しません。|本模拟不显示姓名以外的身份信息。
まだ読み取っていません。|尚未读取。
次は「署名」。お客様に署名していただきます（模擬）。|下一步是「签名」，请客户签名（模拟）。
デモ：読取をスキップ|演示：跳过读取
署名欄（署名済み・模擬）|签名栏（已签名・模拟）
署名欄（未署名・模擬）|签名栏（未签名・模拟）
模擬|模拟
デモ署名済み|演示签名完成
署名する方|签名人
デモ署名を完了|完成演示签名
お客様表示の模擬|客户显示模拟
備考|备注
備考の入力|输入备注
未署名|未签名
署名が済むと確認に進めます。|签名完成后即可进入确认。
お客様が明細を確認（模擬）|客户已确认明细（模拟）
品目：|品目：
紙の確認：|纸张确认：
印刷結果が分かりません。プリンターから紙が出たかを確かめて、どちらかを選んでください。|打印结果不明。请确认打印机是否出纸，再选择其中一项。
紙が出た（確認）|已出纸（确认）
出ていない・再印刷|未出纸・重新打印
確認者と時刻を記録します|记录确认人和时间
印刷する（模擬）|打印（模拟）
品目のない正式単は印刷できません|没有品目的正式单据不能打印|A formal slip with no items cannot be printed|Không thể in phiếu chính thức không có mặt hàng
この追加単を取り消す|撤销这张追加单|Remove this supplement slip|Hủy phiếu bổ sung này
この追加単は取り消せません|这张追加单不能撤销|This supplement slip cannot be removed|Không thể hủy phiếu bổ sung này
1 枚の正式単は|每张正式单据最多
品目まで。|个品目。
超える分は追加単に分けます|超出部分拆到追加单
同名義の追加単|同名义追加单
別名義の単は別々に付款します。実際の送金・現金・帳簿更新は行いません。|不同名义的单据分别付款。不进行实际转账、现金或账簿更新。
まとめて 1 回で付款 · 記録は単ごと|合并一次付款 · 按单记录
同じ名義の追加単は第一単と一緒に 1 回で付款します。システムには単ごとに付款を記録します。|同名义的追加单与第一单合并一次付款，系统按单分别记录付款。
まとめて付款する単|合并付款的单据
付款する単|付款的单据
第一単|第一单
「印刷・追加単へ」で印刷と紙の確認を済ませてください。|请在「打印与追加单据」完成打印和出纸确认。
枚まとめて付款を再現|张合并付款（模拟）
修正はありません。外場の記録のままです。|没有修改，保持外场记录。
内場マスタ由来の演示用スナップショット|来自内场主数据的演示快照
変更|更改
の品目・重量へ|的品目与重量
印刷の前に車号を入れてください|打印前请输入车号|Enter the plate number before printing|Nhập số xe trước khi in
大秤 計量中|大秤称重中|Truck weighing|Đang cân xe
大秤 品目未定|大秤品目未定|Loads not assigned|Chưa gán hàng
大秤|大秤|Truck scale|Bàn cân lớn
大秤で計量|大秤称重|Weigh on truck scale|Cân bằng bàn cân lớn
大秤の計量|大秤称重|Truck scale weighing|Cân bàn cân lớn
大秤の計量を始める|开始大秤称重|Start truck scale weighing|Bắt đầu cân bàn cân lớn
大秤（トラック計量）|大秤（整车称重）|Truck scale (whole truck)|Bàn cân lớn (cân cả xe)
計量中|称重中|Weighing|Đang cân
品目未定|品目未定|Item not set|Chưa gán mặt hàng
品目 未定|品目未定|Item not set|Chưa gán mặt hàng
空車で終了|已空车结束|Finished empty|Đã kết thúc bằng xe rỗng
空車終了|空车结束|Finished empty|Đã cân xe rỗng
空車未計量|空车未称|Empty weight not taken|Chưa cân xe rỗng
回計量|次称重|weighings|lần cân
総重量|总重|Gross weight|Tổng trọng lượng
空車|空车|Empty|Xe rỗng
空車重量|空车重量|Empty truck weight|Trọng lượng xe rỗng
荷下ろし|卸货|Drop-off|Dỡ hàng
荷下ろし後の重量|卸货后重量|Weight after drop-off|Trọng lượng sau khi dỡ
ゴミ|垃圾|Garbage|Rác
伝票に入れない|不计入单据|not on the slip|không ghi vào phiếu
は含まず|不含|not included|không tính
次の計量を入れる|录入下一次称重|Enter next weighing|Nhập lần cân tiếp
空車で終わる|空车结束|Finish with empty truck|Kết thúc bằng xe rỗng
空車の重量を入れる|录入空车重量|Enter empty truck weight|Nhập trọng lượng xe rỗng
品目はまだ選びません。荷下ろしのたびに計量し、あとで割り当てます。|现在不选品目。每次卸货后称重，之后再分配品目。|No item yet. Weigh after each drop-off and assign items later.|Chưa chọn mặt hàng. Cân sau mỗi lần dỡ hàng rồi gán mặt hàng sau.
前回|上次|Previous|Lần trước
順序は自由|顺序自由|Any order|Thứ tự tùy ý
これまで|至今|so far|đến nay
計量と荷下ろし|称重与卸货|Weighings and drop-offs|Lần cân và dỡ hàng
最新|最新|Latest|Mới nhất
割り当てる|分配|Assign|Gán
品目・重量へ|返回品目与重量|Back to items & weights|Về mặt hàng và khối lượng
品目を割り当てる|分配品目|Assign item|Gán mặt hàng
ゴミ（伝票に入れない・別途控除）|垃圾（不计入单据・另行扣除）|Garbage (not on the slip · deducted separately)|Rác (không ghi vào phiếu · trừ riêng)
品目は後からでも変更できます|品目之后也可以修改|You can change the item later|Có thể đổi mặt hàng sau
ダスト|杂质|Dust|Bụi
大秤では選べません|大秤不可选|Not for the truck scale|Không dùng cho bàn cân lớn
控除を確認|确认扣除|Check deductions|Kiểm tra khấu trừ
荷下ろし重量|卸货重量|Drop-off weight|Trọng lượng dỡ
ダスト引|扣杂|Dust deduction|Trừ bụi
品目の既定率（誰でも変更可・変更は記録されます）|品目默认比例（任何人可改・修改会被记录）|Item default rate (anyone may change it · changes are recorded)|Tỷ lệ mặc định của mặt hàng (ai cũng sửa được · thay đổi được ghi lại)
認定控除（任意）|认定扣除（可选）|Judged deduction (optional)|Khấu trừ theo đánh giá (tùy chọn)
水分|水分|Moisture|Độ ẩm
ゴミ混入|混入垃圾|Mixed-in garbage|Lẫn rác
付着物|附着物|Attached matter|Vật bám
その他|其他|Other|Khác
理由・メモは任意です。金額はこの後、内場が最終確認します。|理由和备注可不填。金额之后由内场最终确认。|Reason and note are optional. The office confirms the amount afterwards.|Lý do và ghi chú không bắt buộc. Văn phòng xác nhận số tiền sau.
正味重量|净重|Net weight|Trọng lượng tịnh
この内訳で確定|按此明细确定|Confirm this breakdown|Xác nhận theo chi tiết này
控除する重量（任意）|扣除重量（可选）|Weight to deduct (optional)|Khối lượng khấu trừ (tùy chọn)
ダスト率|杂质比例|Dust rate|Tỷ lệ bụi
ダスト引を修正|修改扣杂|Edit dust deduction|Sửa trừ bụi
メモ|备注|Note|Ghi chú
メモを書く|写备注|Write a note|Viết ghi chú
理由（任意）|理由（可选）|Reason (optional)|Lý do (tùy chọn)
前の計量より重くなっています。計量を確認してください。|比上一次称重更重，请确认称重。|Heavier than the previous weighing. Check the weighing.|Nặng hơn lần cân trước. Hãy kiểm tra lần cân.
0 より大きい整数の重量を入力してください。|请输入大于 0 的整数重量。|Enter a whole weight greater than 0.|Nhập khối lượng nguyên lớn hơn 0.
正味重量が0未満になります。控除を確認してください。|净重将小于 0，请确认扣除。|The net weight would go below 0. Check the deductions.|Trọng lượng tịnh sẽ nhỏ hơn 0. Hãy kiểm tra khấu trừ.
率は 0〜100% の範囲で入力してください。|比例请输入 0〜100%。|Enter a rate from 0 to 100%.|Nhập tỷ lệ từ 0 đến 100%.
0 以上の重量を入力してください。|请输入 0 以上的重量。|Enter a weight of 0 or more.|Nhập khối lượng từ 0 trở lên.
本数で数える品目は大秤に割り当てられません。|按个数计的品目不能分配给大秤。|Items counted in pieces cannot be assigned to a truck-scale load.|Mặt hàng đếm theo cái không thể gán cho bàn cân lớn.
大秤の計量は既に開始されています。|大秤称重已经开始。|Truck scale weighing has already started.|Đã bắt đầu cân bàn cân lớn.
大秤の計量が開始されていません。|大秤称重尚未开始。|Truck scale weighing has not started.|Chưa bắt đầu cân bàn cân lớn.
大秤の計量は既に空車で終了しています。|大秤称重已以空车结束。|Truck scale weighing has already finished with the empty truck.|Đã kết thúc cân bàn cân lớn bằng xe rỗng.
対象の荷下ろしが見つかりません。|找不到该次卸货。|That drop-off was not found.|Không tìm thấy lần dỡ hàng này.
大秤の履歴|大秤记录|Truck scale history|Lịch sử bàn cân lớn
計量開始|开始称重|Weighing started|Bắt đầu cân
計量追加|追加称重|Weighing added|Thêm lần cân
計量の修正|修改称重|Weighing corrected|Sửa lần cân
品目の割り当て|分配品目|Item assigned|Gán mặt hàng
ダスト率の変更|修改杂质比例|Dust rate changed|Đổi tỷ lệ bụi
認定控除の変更|修改认定扣除|Judged deduction changed|Đổi khấu trừ theo đánh giá
品目の既定|品目默认|Item default|Mặc định của mặt hàng
記録|记录|Recorded|Đã ghi
本機デモ：このタブの未確認稿を復元しました（閲覧のみ）。|本机演示：已恢复此标签页的未确认原稿（只读）。|Local demo: this tab’s unconfirmed draft was recovered (read-only).|Bản thử trên máy: đã khôi phục bản nháp chưa xác nhận của thẻ này (chỉ đọc).
本機保存は未確認です。このタブの未確認稿は再読み込み後も復元できます。|本机保存未确认。此标签页的未确认原稿可在刷新后恢复。|Local save is unconfirmed. This tab’s unconfirmed draft can be recovered after reload.|Chưa xác nhận lưu trên máy. Có thể khôi phục bản nháp chưa xác nhận của thẻ này sau khi tải lại.
他のタブの保存版は変更していません。この稿の自動保存・送信は行いません。|另一标签页的保存版本未被修改。此原稿不会自动保存或发送。|The version saved in another tab is unchanged. This draft will not be saved or sent automatically.|Bản đã lưu ở thẻ khác không thay đổi. Bản nháp này sẽ không được tự động lưu hoặc gửi.
他のタブの保存版は変更していません。注文システムには送信していません。|另一标签页的保存版本未被修改，未发送到订单系统。|The version saved in another tab is unchanged. Nothing was sent to the order system.|Bản đã lưu ở thẻ khác không thay đổi. Chưa gửi gì tới hệ thống đơn hàng.
復元はこのタブの再読み込み用です。タブを閉じた後・別端末での復元は保証されません。|恢复仅适用于此标签页刷新。关闭标签页后或换设备，不保证能恢复。|Recovery is for reloading this tab only. Recovery after closing the tab or on another device is not guaranteed.|Chỉ khôi phục khi tải lại thẻ này. Không đảm bảo khôi phục sau khi đóng thẻ hoặc trên thiết bị khác.
診断情報|诊断信息|Diagnostic details|Thông tin chẩn đoán
復元した未確認稿は閲覧のみです。編集・削除・引き渡し・新規作成はできません。|恢复的未确认原稿仅供查看，不能编辑、删除、交接或新建。|The recovered unconfirmed draft is read-only. Editing, deletion, handoff and creation are unavailable.|Bản nháp chưa xác nhận đã khôi phục chỉ để xem. Không thể sửa, xóa, bàn giao hoặc tạo mới.
`;
for (const row of supplemental.trim().split('\n')) {
  const [ja,zh,en,vi] = row.split('|');
  // Office-only strings deliberately have only zh: the office allows ja/zh.
  messages[ja] = { zh, ...(en ? {en} : {}), ...(vi ? {vi} : {}) };
}
