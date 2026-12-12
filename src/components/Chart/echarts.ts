/**
 * ECharts 按需引入的唯一入口：只註冊用到的圖表與元件，打包才不會帶進整套 echarts（約 1 MB）。
 * 新圖表（R03 長條／折線、R04、R08）在這裡加上對應的 Chart 與 Component，其他檔案不要直接
 * import "echarts"（整包）。
 */
import { PieChart } from "echarts/charts";
import { TitleComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([PieChart, TitleComponent, TooltipComponent, CanvasRenderer]);

export { echarts };
export type { EChartsCoreOption, ECharts, ECElementEvent } from "echarts/core";
