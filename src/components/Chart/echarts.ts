/**
 * ECharts 按需引入的唯一入口：只註冊用到的圖表與元件，打包才不會帶進整套 echarts（約 1 MB）。
 * 新圖表（R03 長條／折線、R04、R08）在這裡加上對應的 Chart 與 Component，其他檔案不要直接
 * import "echarts"（整包）。
 */
import { BarChart, LineChart, PieChart } from "echarts/charts";
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TitleComponent,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([
  PieChart,
  // R03 收支趨勢、R04 期間比較的長條圖；直角座標要 Grid，系列切換要 Legend
  BarChart,
  GridComponent,
  LegendComponent,
  // R08 淨資產走勢（折線）
  LineChart,
  // 比較報表趨勢圖的平均線
  MarkLineComponent,
  TitleComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export { echarts };
export type { EChartsCoreOption, ECharts, ECElementEvent } from "echarts/core";
