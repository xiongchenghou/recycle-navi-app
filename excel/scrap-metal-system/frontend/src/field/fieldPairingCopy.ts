/**
 * 外場の接続コード画面と「⋯」メニューの文言（日・中・EN・VI）。
 * 出どころは D 草稿 v1（https://claude.ai/artifact/LjjGehDh5FoSAjBwD9Bg4p ・大王 10-18 点頭）。
 * 「やめて新しいコードで」の確認と「外せたか分からない」は旧外場（field-frontend FieldConnectionEntry）の文言を引き継いだ。
 * 🔴 中・英・越は D の起草。上線前に母語の人が核る。
 */
import type { FieldLang } from './fieldCopy';

export type FieldPairingCopy = {
  brand: string; notConnected: string;
  title: string; lead: string; connect: string; connecting: string;
  bad: string; badSub: string;
  locked: string; lockedSub: string; lockedLeft: string; lockedSoon: string;
  ended: string; endedSub: string;
  offline: string; offlineSub: string;
  unknown: string; unknownSub: string; checkResult: string; quit: string;
  quitTitle: string; quitBody1: string; quitBody2: string; quitYes: string; back: string;
  menu: string; fullscreen: string; leave: string; leaveNote: string;
  leaveTitle: string; leaveBody: string; leaveUnsent: string; leaveUnsentSub: string; leaveYes: string;
  leaving: string; leaveFailed: string; leaveWaitSave: string;
  /** 固定端末の入場（V164・大王 2026-10-19 草稿 v2） */
  entry: FieldEntryCopy;
};

export type FieldEntryCopy = {
  unregTitle: string; unregLead: string;
  chooseTitle: string; chooseRegister: string; chooseToday: string; chooseNote: string;
  nameTitle: string; nameTodayTitle: string; namePlaceholder: string; nameTodayPlaceholder: string;
  nameRegister: string; nameToday: string; nameNote: string;
  nameTaken: string; nameInvalid: string; todayOnlyCode: string;
  registeredTitle: string; registeredNote: string;
  waitingTitle: string; waitingRegistered: string; waitingToday: string; waitingNote: string;
  entering: string; enteringRetry: string;
  notRegTitle: string; notRegSub: string; notRegButton: string; notRegNote: string;
  next: string; reconnect: string; sending: string;
};

export const FIELD_PAIRING_COPY: Record<FieldLang, FieldPairingCopy> = {
  ja: {
    brand: '外場', notConnected: '未接続',
    title: '接続コードを入れてください', lead: '事務所でもらった 6 桁の数字', connect: '接続', connecting: 'つないでいます…',
    bad: 'コードが違います。', badSub: '数字を確かめて、もう一度入れてください。',
    locked: '続けて違ったので、少し待ってください。', lockedSub: '急ぐときは事務所に声をかけてください。',
    lockedLeft: 'あと {t} で入れられます', lockedSoon: 'しばらく待ってから、もう一度入れてください。',
    ended: '班が終わったか、この端末が外されました。', endedSub: '事務所で新しいコードをもらって入れてください。',
    offline: 'ネットにつながっていません。', offlineSub: 'コードは先に入れておけます。つながると「接続」が押せます。',
    unknown: 'コードは送りましたが、つながったかまだ分かりません。', unknownSub: 'もう一度は送りません。「結果を確認」を押してください。',
    checkResult: '結果を確認', quit: 'やめて新しいコードで',
    quitTitle: '接続をやめますか？',
    quitBody1: '送ったコードがサーバーに届いている可能性があります。その場合、使われない端末がサーバーに残ることがあります。',
    quitBody2: 'やめたあとは、事務所で新しいコードを受け取って、もう一度つなげます。', quitYes: '接続をやめる', back: '戻る',
    menu: 'メニュー', fullscreen: '全画面にする', leave: 'この端末を外す', leaveNote: '外すと、もう一度コードを入れるまで使えません',
    leaveTitle: 'この端末を外しますか？', leaveBody: '外すと、事務所で新しいコードをもらって入れ直すまで、この端末では入力できません。',
    leaveUnsent: 'まだ内場へ送っていない車番があります：', leaveUnsentSub: '先に「内場へ送信」してください。', leaveYes: '外す',
    leaveWaitSave: '入力を保存しています。終わると「外す」が押せます。', leaving: '外しています…', leaveFailed: '外せたか、まだ確認できていません。もう一度「外す」を押してください。',
    entry: {
      unregTitle: 'この端末はまだ登録されていません', unregLead: '事務所の PC で「6 桁コード」を出してもらい、入れてください',
      chooseTitle: 'この端末をどう使いますか？', chooseRegister: 'この端末を登録する', chooseToday: '今日だけ使う',
      chooseNote: '登録すると、明日から「営業開始」だけで使えます',
      nameTitle: 'この端末の名前', nameTodayTitle: 'この端末の名前（今日だけ）', namePlaceholder: '例：外場 DT3', nameTodayPlaceholder: '例：臨時：外場',
      nameRegister: 'この名前で登録する', nameToday: 'この名前で今日だけ使う', nameNote: '名前が空だと押せません・同じ名前は使えません',
      nameTaken: 'この名前はもう使われています。別の名前にしてください。', nameInvalid: '名前を 32 字までで入れてください。',
      todayOnlyCode: 'このコードは今日だけ使えるコードです。登録するには管理者に登録のコードを出してもらってください。',
      registeredTitle: '「{name}」を登録しました', registeredNote: '次からも同じブラウザ（ホーム画面のアイコン）から開いてください。ほかのブラウザで開くと「未登録」と出ます。',
      waitingTitle: '営業開始をお待ちください', waitingRegistered: '{name}・登録済み', waitingToday: '{name}・今日だけ',
      waitingNote: '事務所の PC で「営業開始」を押すと、ひとりでにつながります',
      entering: 'つないでいます…', enteringRetry: 'つながりません。10 秒ごとにやり直しています…',
      notRegTitle: 'この端末は登録されていません', notRegSub: '営業中でも、登録されていない端末は使えません',
      notRegButton: '6 桁コードを入れる', notRegNote: '事務所の PC の「登録済み端末」でコードを出します',
      next: 'つづける', reconnect: '登録した端末としてもう一度つなぐ', sending: '送っています…',
    },
  },
  zh: {
    brand: '外场', notConnected: '未连接',
    title: '请输入连接码', lead: '办公室给的 6 位数字', connect: '连接', connecting: '正在连接…',
    bad: '连接码不对。', badSub: '请核对数字，再输一次。',
    locked: '连续输错了，请稍等。', lockedSub: '着急的话请找办公室。',
    lockedLeft: '还有 {t} 可以再输', lockedSoon: '请稍等一会儿再输。',
    ended: '班次已结束，或本机已被外掉。', endedSub: '请到办公室拿新的连接码输入。',
    offline: '没有连上网络。', offlineSub: '可以先把码输进去，联网后就能按「连接」。',
    unknown: '连接码已发出，但还不知道连上没有。', unknownSub: '不会再发一次。请按「确认结果」。',
    checkResult: '确认结果', quit: '放弃，用新码',
    quitTitle: '放弃这次连接？',
    quitBody1: '发出的连接码可能已经到达服务器。这种情况下，服务器上可能留下没人使用的终端。',
    quitBody2: '放弃后，请在办公室领取新的连接码，重新连接。', quitYes: '放弃连接', back: '返回',
    menu: '菜单', fullscreen: '全屏', leave: '外掉本机', leaveNote: '外掉后要重新输码才能用',
    leaveTitle: '要外掉本机吗？', leaveBody: '外掉后，要到办公室拿新码重新输入，本机才能再录入。',
    leaveUnsent: '还有没送内场的车号：', leaveUnsentSub: '请先「发送到内场」。', leaveYes: '外掉',
    leaveWaitSave: '正在保存录入，存完才能按「外掉」。', leaving: '正在外掉…', leaveFailed: '还没能确认是否已外掉。请再按一次「外掉」。',
    entry: {
      unregTitle: '本机还没有登记', unregLead: '请办公室在 PC 上出一个「6 位码」，再输进来',
      chooseTitle: '本机怎么用？', chooseRegister: '登记本机', chooseToday: '只今天用',
      chooseNote: '登记后，从明天起只要「营业开始」就能用',
      nameTitle: '本机的名字', nameTodayTitle: '本机的名字（只今天）', namePlaceholder: '例：外场 DT3', nameTodayPlaceholder: '例：临时：外场',
      nameRegister: '用这个名字登记', nameToday: '用这个名字只今天用', nameNote: '名字空着不能按，也不能和别的同名',
      nameTaken: '这个名字已经有人用了，请换一个。', nameInvalid: '名字请在 32 个字以内。',
      todayOnlyCode: '这个码只能今天用。要登记，请管理员出登记用的码。',
      registeredTitle: '已登记「{name}」', registeredNote: '下次也请用同一个浏览器（主屏幕图标）打开。用别的浏览器会显示「未登记」。',
      waitingTitle: '请等待营业开始', waitingRegistered: '{name}（已登记）', waitingToday: '{name}（只今天）',
      waitingNote: '办公室在 PC 上按「营业开始」后会自动连上',
      entering: '正在连接…', enteringRetry: '连不上。每 10 秒自动重试…',
      notRegTitle: '本机没有登记', notRegSub: '营业中，没登记的设备也不能用',
      notRegButton: '输入 6 位码', notRegNote: '办公室在 PC 的「已登记平板」里出码',
      next: '继续', reconnect: '以已登记设备重新连接', sending: '正在发送…',
    },
  },
  en: {
    brand: 'Field', notConnected: 'Not connected',
    title: 'Enter the connection code', lead: 'The 6-digit number from the office', connect: 'Connect', connecting: 'Connecting…',
    bad: 'That code is not right.', badSub: 'Check the numbers and enter it again.',
    locked: 'Too many wrong codes. Please wait a little.', lockedSub: 'If it is urgent, ask the office.',
    lockedLeft: 'You can try again in {t}', lockedSoon: 'Please wait a while, then try again.',
    ended: 'The shift has ended, or this device was removed.', endedSub: 'Get a new code from the office and enter it.',
    offline: 'No network connection.', offlineSub: 'You can type the code now. “Connect” works once the network is back.',
    unknown: 'The code was sent, but we do not know yet if it connected.', unknownSub: 'It will not be sent again. Tap “Check result”.',
    checkResult: 'Check result', quit: 'Give up, use a new code',
    quitTitle: 'Abandon this pairing?',
    quitBody1: 'The code may have reached the server. In that case an unused terminal may remain on the server.',
    quitBody2: 'After abandoning, get a new code at the office and connect again.', quitYes: 'Abandon pairing', back: 'Back',
    menu: 'Menu', fullscreen: 'Full screen', leave: 'Remove this device', leaveNote: 'After removing, a new code is needed',
    leaveTitle: 'Remove this device?', leaveBody: 'After removing, this device cannot take input until a new code from the office is entered.',
    leaveUnsent: 'These vehicles are not sent to the office yet:', leaveUnsentSub: 'Please tap “Send to office” first.', leaveYes: 'Remove',
    leaveWaitSave: 'Saving your input. “Remove” will be available when it finishes.', leaving: 'Removing…', leaveFailed: 'We cannot confirm yet that it was removed. Tap “Remove” again.',
    entry: {
      unregTitle: 'This device is not registered yet', unregLead: 'Ask the office for a 6-digit code on the PC, then enter it',
      chooseTitle: 'How will this device be used?', chooseRegister: 'Register this device', chooseToday: 'Use today only',
      chooseNote: 'Once registered, it works from tomorrow with just “Start”',
      nameTitle: 'Name of this device', nameTodayTitle: 'Name of this device (today only)', namePlaceholder: 'e.g. 外場 DT3', nameTodayPlaceholder: 'e.g. 臨時：外場',
      nameRegister: 'Register with this name', nameToday: 'Use today with this name', nameNote: 'A name is required and must not be used by another device',
      nameTaken: 'That name is already used. Please choose another.', nameInvalid: 'Please enter a name of up to 32 characters.',
      todayOnlyCode: 'This code is for today only. To register, ask an administrator for a registration code.',
      registeredTitle: 'Registered “{name}”', registeredNote: 'Next time, open it from the same browser (home screen icon). Another browser will show “not registered”.',
      waitingTitle: 'Waiting for business to start', waitingRegistered: '{name} · registered', waitingToday: '{name} · today only',
      waitingNote: 'It connects by itself when the office presses “Start” on the PC',
      entering: 'Connecting…', enteringRetry: 'Cannot connect. Retrying every 10 seconds…',
      notRegTitle: 'This device is not registered', notRegSub: 'Unregistered devices cannot be used, even during business hours',
      notRegButton: 'Enter a 6-digit code', notRegNote: 'The office issues the code under “Registered tablets” on the PC',
      next: 'Continue', reconnect: 'Reconnect as the registered device', sending: 'Sending…',
    },
  },
  vi: {
    brand: 'Bãi ngoài', notConnected: 'Chưa kết nối',
    title: 'Nhập mã kết nối', lead: 'Dãy 6 số văn phòng đưa cho bạn', connect: 'Kết nối', connecting: 'Đang kết nối…',
    bad: 'Mã không đúng.', badSub: 'Hãy kiểm tra lại các số và nhập lại.',
    locked: 'Nhập sai nhiều lần. Vui lòng đợi một chút.', lockedSub: 'Nếu gấp, hãy hỏi văn phòng.',
    lockedLeft: 'Có thể nhập lại sau {t}', lockedSoon: 'Vui lòng đợi một lúc rồi thử lại.',
    ended: 'Ca làm đã kết thúc, hoặc máy này đã bị gỡ.', endedSub: 'Hãy lấy mã mới ở văn phòng rồi nhập.',
    offline: 'Không có kết nối mạng.', offlineSub: 'Có thể nhập mã trước. Có mạng thì bấm được “Kết nối”.',
    unknown: 'Mã đã được gửi, nhưng chưa biết đã kết nối chưa.', unknownSub: 'Sẽ không gửi lại. Hãy bấm “Kiểm tra kết quả”.',
    checkResult: 'Kiểm tra kết quả', quit: 'Bỏ, dùng mã mới',
    quitTitle: 'Bỏ lần ghép nối này?',
    quitBody1: 'Mã có thể đã đến máy chủ. Khi đó máy chủ có thể còn một thiết bị không dùng.',
    quitBody2: 'Sau khi bỏ, hãy nhận mã mới tại văn phòng và kết nối lại.', quitYes: 'Bỏ ghép nối', back: 'Quay lại',
    menu: 'Menu', fullscreen: 'Toàn màn hình', leave: 'Gỡ máy này', leaveNote: 'Gỡ xong phải nhập mã mới mới dùng được',
    leaveTitle: 'Gỡ máy này?', leaveBody: 'Gỡ xong, máy này không nhập được cho đến khi nhập mã mới từ văn phòng.',
    leaveUnsent: 'Còn xe chưa gửi về văn phòng:', leaveUnsentSub: 'Hãy bấm “Gửi về văn phòng” trước.', leaveYes: 'Gỡ',
    leaveWaitSave: 'Đang lưu dữ liệu. Lưu xong mới bấm “Gỡ” được.', leaving: 'Đang gỡ…', leaveFailed: 'Chưa xác nhận được đã gỡ hay chưa. Hãy bấm “Gỡ” lần nữa.',
    entry: {
      unregTitle: 'Máy này chưa được đăng ký', unregLead: 'Nhờ văn phòng tạo “mã 6 số” trên PC rồi nhập vào',
      chooseTitle: 'Dùng máy này thế nào?', chooseRegister: 'Đăng ký máy này', chooseToday: 'Chỉ dùng hôm nay',
      chooseNote: 'Đăng ký rồi thì từ mai chỉ cần “営業開始” là dùng được',
      nameTitle: 'Tên của máy này', nameTodayTitle: 'Tên của máy này (chỉ hôm nay)', namePlaceholder: '外場 DT3', nameTodayPlaceholder: '臨時：外場',
      nameRegister: 'Đăng ký với tên này', nameToday: 'Dùng hôm nay với tên này', nameNote: 'Phải có tên và không được trùng tên máy khác',
      nameTaken: 'Tên này đã có máy dùng. Hãy chọn tên khác.', nameInvalid: 'Hãy nhập tên tối đa 32 ký tự.',
      todayOnlyCode: 'Mã này chỉ dùng được hôm nay. Muốn đăng ký, hãy nhờ quản lý tạo mã đăng ký.',
      registeredTitle: 'Đã đăng ký “{name}”', registeredNote: 'Lần sau hãy mở bằng cùng trình duyệt (biểu tượng màn hình chính). Mở bằng trình duyệt khác sẽ hiện “chưa đăng ký”.',
      waitingTitle: 'Vui lòng chờ bắt đầu làm việc', waitingRegistered: '{name} · đã đăng ký', waitingToday: '{name} · chỉ hôm nay',
      waitingNote: 'Khi văn phòng bấm “営業開始” trên PC, máy sẽ tự kết nối',
      entering: 'Đang kết nối…', enteringRetry: 'Không kết nối được. Đang thử lại mỗi 10 giây…',
      notRegTitle: 'Máy này chưa được đăng ký', notRegSub: 'Dù đang làm việc, máy chưa đăng ký cũng không dùng được',
      notRegButton: 'Nhập mã 6 số', notRegNote: 'Văn phòng tạo mã ở mục “登録済み端末” trên PC',
      next: 'Tiếp tục', reconnect: 'Kết nối lại như máy đã đăng ký', sending: 'Đang gửi…',
    },
  },
};
