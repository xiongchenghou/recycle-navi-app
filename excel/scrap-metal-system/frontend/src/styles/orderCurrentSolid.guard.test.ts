import { describe, expect, it } from 'vitest';
import tabsCss from './order-tabs.css?raw';
import tabBarSource from '../components/TabBar.tsx?raw';
import drawerSource from '../components/OrderListDrawer.tsx?raw';

/**
 * 手机抬头（.order-current）＝和 PC 选中标签同样的纯色实底（大王 10-06 批准・订单标签纯色方案）。
 * 取引区分は data-order-type で CSS に渡す。ここが外れると、手机だけ淡色札／灰地に戻る。
 */
describe('手机抬头と一覧の現在行は取引区分の純色', () => {
  it('抬头の背景は買取＝青／販売＝橙の実底（白字・勾配なし）', () => {
    expect(tabsCss).toMatch(/\.order-current \{ background: var\(--tab-solid-purchase, #0071e3\); color: #ffffff; \}/);
    expect(tabsCss).toMatch(/\.order-current\[data-order-type='SALE'\] \{ background: var\(--tab-solid-sale, #FF7900\); \}/);
    expect(tabsCss).not.toMatch(/gradient/);
  });
  it('札は白底本色字（販売は白底で読める深橙 #B35500）、「＋」は白底、会計済の緑字は白にする', () => {
    expect(tabsCss).toMatch(/\.order-current \.slip-type-badge \{ background: #ffffff;/);
    expect(tabsCss).toMatch(/data-order-type='SALE'\] \.slip-type-badge \{ color: #B35500; \}/);
    expect(tabsCss).toMatch(/\.order-current__new \{[^}]*background: #ffffff;/);
    expect(tabsCss).toMatch(/\.order-current \.sale-accounting-badge \{ color: #ffffff !important; \}/);
  });
  it('「＋」は深色主題でも白底に深字（淡い青字は白底で 1.76:1 しかなく読めない）、抬头の札の字は白底で読める色', () => {
    const dark = tabsCss.split('\n').find(line => line.startsWith('.dark .order-current__new'));
    expect(dark).toBeDefined();
    expect(dark!).toMatch(/color: #235ac6;/);
    expect(dark!).not.toMatch(/#a4c4ff/i);
    // 札の字: 買取 #0071e3（白底 4.70）／販売 #B35500（白底 4.98）。橙 #FF7900（白底 2.63）や白は不可
    const badge = tabsCss.match(/\.order-current \.slip-type-badge \{[^}]*color: var\(--tab-solid-purchase, (#[0-9A-Fa-f]{6})\)/);
    expect(badge?.[1].toUpperCase()).toBe('#0071E3');
    const saleBadge = tabsCss.match(/data-order-type='SALE'\] \.slip-type-badge \{ color: (#[0-9A-Fa-f]{6}); \}/);
    expect(saleBadge?.[1].toUpperCase()).toBe('#B35500');
    expect(saleBadge?.[1].toUpperCase()).not.toBe('#FF7900');
  });
  it('抽屉の現在行の左レールは取引区分で青／橙（以前は買売とも #235ac6）', () => {
    expect(tabsCss).toMatch(/\.order-tabs-row\[data-current='true'\] \{ border-left: 3px solid var\(--tab-solid-purchase, #0071e3\);/);
    expect(tabsCss).toMatch(/\[data-current='true'\]\[data-order-type='SALE'\] \{ border-left-color: var\(--tab-solid-sale, #FF7900\); \}/);
    expect(tabsCss).not.toContain('#235ac6; background: rgb(var(--card-alt))');
  });
  it('取引区分の属性を TabBar と OrderListDrawer が実際に出している', () => {
    expect(tabBarSource).toContain("data-order-type={activeTab?.slipType === 'SALE' ? 'SALE' : 'PURCHASE'}");
    expect(drawerSource).toContain("data-order-type={tab.slipType === 'SALE' ? 'SALE' : 'PURCHASE'}");
  });
});
