// 外場の平板の入場の文言（日・中・EN・VI）。
// 出どころ: D 草稿 v1（https://claude.ai/artifact/CP9Uf9vA5XGt13EH6x6mCa ・大王 2026-10-20 点頭）⑤〜⑩ の日本語。
// 草稿 v2（10-19・#982 主前端 fieldPairingCopy.ts の entry）と同じ文は、その中・英・越をそのまま使う。
// 🔴 v1 で新しく足した文（今日だけ「0:00 で切れます」・⑨ の注意・⑩ のメニュー・見出しの札）の中・英・越は 2.2 の起草。上線前に母語の人が核る。
//
// 黄色い枠（「コードは PC で出します」）だけは四語切替に従わない: 日本語＋下の行に中文、固定（店員・管理者だけが見る・今週の管理者は中国人）。

export const FIELD_ENTRY_COPY = {
  ja: {
    chipUnregistered: '未登録', chipNotConnected: '未接続', chipRegister: '登録', chipRegistered: '登録済み',
    codeTitle: '接続コードを入れてください', codeLead: '事務所でもらった 6 桁の数字',
    ended: '班が終わったか、この端末が外されました。事務所で新しいコードをもらって入れてください。',
    reconnect: '登録した端末としてもう一度つなぐ',
    unregTitle: 'この端末は登録されていません', unregSub: '営業中でも、登録されていない端末は使えません', unregButton: '6 桁コードを入れる',
    chooseTitle: 'この端末をどう使いますか？',
    chooseRegister: 'この端末を登録する', chooseRegisterSub: '明日から「営業開始」だけで使えます',
    chooseToday: '今日だけ使う', chooseTodaySub: '0:00 で切れます',
    nameTitle: 'この端末の名前', nameTodayTitle: 'この端末の名前（今日だけ）',
    nameRegister: 'この名前で登録する', nameToday: 'この名前で今日だけ使う', nameNote: '名前が空だと押せません・同じ名前は使えません',
    nameTaken: 'この名前はもう使われています。別の名前にしてください。', nameInvalid: '名前を 32 字までで入れてください。',
    todayOnlyCode: 'このコードは今日だけ使えるコードです。登録するには管理者に登録のコードを出してもらってください。',
    registeredTitle: '「{name}」を登録しました',
    registeredWarn: '⚠ 次から必ずホーム画面のアイコンから開いてください。Safari で開くと「未登録」と表示されます。',
    next: 'つづける', sending: '送っています…', back: '戻る',
    waitingTitle: '営業開始をお待ちください', waitingRegistered: '{name}・登録済み', waitingToday: '{name}・今日だけ',
    waitingNote: '事務所の PC で「営業開始」を押すと、ひとりでにつながります',
    entering: 'つないでいます…', enteringRetry: 'つながりません。10 秒ごとにやり直しています…',
    menuRegister: 'この端末を登録する', menuRegisterSub: '明日からコード不要になります',
  },
  zh: {
    chipUnregistered: '未登记', chipNotConnected: '未连接', chipRegister: '登记', chipRegistered: '已登记',
    codeTitle: '请输入连接码', codeLead: '办公室给的 6 位数字',
    ended: '班次已结束，或本机已被外掉。请到办公室拿新的连接码输入。',
    reconnect: '以已登记设备重新连接',
    unregTitle: '本机没有登记', unregSub: '营业中，没登记的设备也不能用', unregButton: '输入 6 位码',
    chooseTitle: '本机怎么用？',
    chooseRegister: '登记本机', chooseRegisterSub: '登记后，从明天起只要「営業開始」就能用',
    chooseToday: '只今天用', chooseTodaySub: '0:00 失效',
    nameTitle: '本机的名字', nameTodayTitle: '本机的名字（只今天）',
    nameRegister: '用这个名字登记', nameToday: '用这个名字只今天用', nameNote: '名字空着不能按・不能和别的同名',
    nameTaken: '这个名字已经有人用了，请换一个。', nameInvalid: '名字请在 32 个字以内。',
    todayOnlyCode: '这个码只能今天用。要登记，请管理员出登记用的码。',
    registeredTitle: '已登记「{name}」',
    registeredWarn: '⚠ 下次请务必从主屏幕图标打开。用 Safari 打开会显示「未登记」。',
    next: '继续', sending: '正在发送…', back: '返回',
    waitingTitle: '请等待营业开始', waitingRegistered: '{name}・已登记', waitingToday: '{name}・只今天',
    waitingNote: '办公室在 PC 上按「営業開始」后会自动连上',
    entering: '正在连接…', enteringRetry: '连不上。每 10 秒自动重试…',
    menuRegister: '登记本机', menuRegisterSub: '从明天起不用输码',
  },
  en: {
    chipUnregistered: 'Not registered', chipNotConnected: 'Not connected', chipRegister: 'Register', chipRegistered: 'Registered',
    codeTitle: 'Enter the connection code', codeLead: 'The 6-digit number from the office',
    ended: 'The shift has ended, or this device was removed. Get a new code from the office and enter it.',
    reconnect: 'Reconnect as the registered device',
    unregTitle: 'This device is not registered', unregSub: 'Unregistered devices cannot be used, even during business hours', unregButton: 'Enter a 6-digit code',
    chooseTitle: 'How will this device be used?',
    chooseRegister: 'Register this device', chooseRegisterSub: 'Once registered, it works from tomorrow with just “営業開始”',
    chooseToday: 'Use today only', chooseTodaySub: 'Ends at 0:00',
    nameTitle: 'Name of this device', nameTodayTitle: 'Name of this device (today only)',
    nameRegister: 'Register with this name', nameToday: 'Use today with this name', nameNote: 'A name is required and must not be used by another device',
    nameTaken: 'That name is already used. Please choose another.', nameInvalid: 'Please enter a name of up to 32 characters.',
    todayOnlyCode: 'This code is for today only. To register, ask an administrator for a registration code.',
    registeredTitle: 'Registered “{name}”',
    registeredWarn: '⚠ From now on, always open it from the home screen icon. Opening it in Safari shows “not registered”.',
    next: 'Continue', sending: 'Sending…', back: 'Back',
    waitingTitle: 'Waiting for business to start', waitingRegistered: '{name} · registered', waitingToday: '{name} · today only',
    waitingNote: 'It connects by itself when the office presses “営業開始” on the PC',
    entering: 'Connecting…', enteringRetry: 'Cannot connect. Retrying every 10 seconds…',
    menuRegister: 'Register this device', menuRegisterSub: 'No code needed from tomorrow',
  },
  vi: {
    chipUnregistered: 'Chưa đăng ký', chipNotConnected: 'Chưa kết nối', chipRegister: 'Đăng ký', chipRegistered: 'Đã đăng ký',
    codeTitle: 'Nhập mã kết nối', codeLead: 'Dãy 6 số văn phòng đưa cho bạn',
    ended: 'Ca làm đã kết thúc, hoặc máy này đã bị gỡ. Hãy lấy mã mới ở văn phòng rồi nhập.',
    reconnect: 'Kết nối lại như máy đã đăng ký',
    unregTitle: 'Máy này chưa được đăng ký', unregSub: 'Dù đang làm việc, máy chưa đăng ký cũng không dùng được', unregButton: 'Nhập mã 6 số',
    chooseTitle: 'Dùng máy này thế nào?',
    chooseRegister: 'Đăng ký máy này', chooseRegisterSub: 'Đăng ký rồi thì từ mai chỉ cần “営業開始” là dùng được',
    chooseToday: 'Chỉ dùng hôm nay', chooseTodaySub: 'Hết hạn lúc 0:00',
    nameTitle: 'Tên của máy này', nameTodayTitle: 'Tên của máy này (chỉ hôm nay)',
    nameRegister: 'Đăng ký với tên này', nameToday: 'Dùng hôm nay với tên này', nameNote: 'Phải có tên và không được trùng tên máy khác',
    nameTaken: 'Tên này đã có máy dùng. Hãy chọn tên khác.', nameInvalid: 'Hãy nhập tên tối đa 32 ký tự.',
    todayOnlyCode: 'Mã này chỉ dùng được hôm nay. Muốn đăng ký, hãy nhờ quản lý tạo mã đăng ký.',
    registeredTitle: 'Đã đăng ký “{name}”',
    registeredWarn: '⚠ Từ lần sau, hãy luôn mở bằng biểu tượng trên màn hình chính. Mở bằng Safari sẽ hiện “chưa đăng ký”.',
    next: 'Tiếp tục', sending: 'Đang gửi…', back: 'Quay lại',
    waitingTitle: 'Vui lòng chờ bắt đầu làm việc', waitingRegistered: '{name} · đã đăng ký', waitingToday: '{name} · chỉ hôm nay',
    waitingNote: 'Khi văn phòng bấm “営業開始” trên PC, máy sẽ tự kết nối',
    entering: 'Đang kết nối…', enteringRetry: 'Không kết nối được. Đang thử lại mỗi 10 giây…',
    menuRegister: 'Đăng ký máy này', menuRegisterSub: 'Từ mai không cần nhập mã',
  },
};

/** 黄色い枠。日本語（太字の部分は bold の配列）＋中文の行。full＝⑤（括弧の補足あり）、⑥ は補足なし */
export const FIELD_CODE_WHERE = Object.freeze({
  title: 'コードは PC で出します', titleZh: '码在电脑上出：',
  items: Object.freeze([
    Object.freeze({
      ja: [['b', '開単頁のいちばん上の黄色い帯']], jaFull: '（外場の帯・営業中で外場端末がないとき）',
      zh: '开单页最上面的黄条', zhFull: '（外场那一条，营业中没外场平板时自动出现）',
    }),
    Object.freeze({
      ja: [['', 'メニュー「'], ['b', '今日の受付'], ['', '」→「'], ['b', '＋ 端末を登録する'], ['', '」で「'], ['b', '外場'], ['', '」を選ぶ（管理者）／「'], ['b', '今日だけのコードを出す'], ['', '」']],
      jaFull: '',
      zh: '菜单「今日の受付」→「＋ 端末を登録する」选「外場」（管理员，正式登记）／「今日だけのコードを出す」（只今天用）', zhFull: '',
    }),
  ]),
});

export const fillName = (text, name) => text.replace('{name}', name ?? '');
