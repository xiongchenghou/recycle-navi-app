export const fieldHomeCopy = {
  ja:{shiftTest:'テスト用',shiftLive:'営業用',shiftTestHint:'この端末はテスト用のシフトに接続しています。',shiftLiveHint:'この端末は営業用のシフトに接続しています。',emptyHint:'車が来たら「新しい来場」を押してください',emptyNew:'新しい来場',send:'内場へ送信',move:'右下の持ち手で移動',cancelled:'取り消した来場',unavailable:'現在は取り消せません',restoreGap:'取り消した来場の復元は接続待ちです'},
  zh:{shiftTest:'测试班次',shiftLive:'营业班次',shiftTestHint:'本机连接到测试班次。',shiftLiveHint:'本机连接到营业班次。',emptyHint:'车来了就按「新来场」',emptyNew:'新来场',send:'送内场',move:'拖右下握柄移动',cancelled:'已取消来场',unavailable:'当前不能取消',restoreGap:'已取消来场的恢复功能尚待接入'},
  en:{shiftTest:'Test shift',shiftLive:'Live shift',shiftTestHint:'This terminal is connected to a test shift.',shiftLiveHint:'This terminal is connected to a live shift.',emptyHint:'When a car arrives, press “New visit”',emptyNew:'New visit',send:'Send to office',move:'Drag the corner grip',cancelled:'Cancelled visits',unavailable:'Cannot cancel this visit now',restoreGap:'Restoring cancelled visits is not connected yet'},
  vi:{shiftTest:'Ca thử nghiệm',shiftLive:'Ca chính thức',shiftTestHint:'Thiết bị này đang kết nối với ca thử nghiệm.',shiftLiveHint:'Thiết bị này đang kết nối với ca chính thức.',emptyHint:'Khi xe đến, hãy bấm “Lượt xe mới”',emptyNew:'Lượt xe mới',send:'Gửi văn phòng',move:'Kéo tay nắm góc dưới',cancelled:'Lượt đã hủy',unavailable:'Hiện không thể hủy lượt này',restoreGap:'Chưa kết nối chức năng khôi phục lượt đã hủy'},
};

const wholeTruckMove={ja:'車は指で自由に動かせます',zh:'拖动车辆可调整位置',en:'Drag any part of the truck to move',vi:'Kéo xe để di chuyển'};
for(const locale of Object.keys(fieldHomeCopy))fieldHomeCopy[locale].wholeTruckMove=wholeTruckMove[locale];

const truckEntering={ja:'入力中',zh:'录入中',en:'Entering',vi:'Đang nhập'};
for(const locale of Object.keys(fieldHomeCopy))fieldHomeCopy[locale].truckEntering=truckEntering[locale];

// 切れているあいだは新しい車を作らない（大王 2026-10-19：その車は内場が伝票を作る）。来場一覧と新しい来場の画面で同じ文言
export const fieldOfflineNewCarCopy={ja:'通信が切れています。新しい車は内場で伝票を作ります（口頭で伝えてください）',zh:'网络断了。新来的车由内场开单（请口头告诉内场）',en:'Connection lost. The office makes the slip for new cars (tell them in person)',vi:'Mất kết nối. Văn phòng sẽ lập phiếu cho xe mới (hãy báo trực tiếp)'};
