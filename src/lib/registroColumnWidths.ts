export type RegistroCapacityColumns = {
  id: number;
  indicatorIds: number[];
  showAverage?: boolean;
};

export type RegistroHeaderMeasurements = {
  indicators: Record<number, number>;
  capacities: Record<number, number>;
};

const MIN_INDICATOR_WIDTH = 44;
export const REGISTRO_UNIT_AVERAGE_WIDTH = 40;
export const REGISTRO_CAPACITY_AVERAGE_WIDTH = 35;
export const REGISTRO_CAPACITY_AVERAGE_BACKGROUND = '#edf4e9';

/** Fit every label first, then share the remaining space between indicators. */
export function calculateRegistroColumnWidths(
  capacities: RegistroCapacityColumns[],
  measurements: RegistroHeaderMeasurements,
  viewportWidth: number,
  fixedWidth: number,
  averageColumnCount = capacities.length,
  showCapacityAverages = false,
) {
  const averageWidth = REGISTRO_UNIT_AVERAGE_WIDTH;
  const capacityAverageWidth = REGISTRO_CAPACITY_AVERAGE_WIDTH;
  const capacityAverageTotal = showCapacityAverages ? capacities.filter(capacity => capacity.showAverage !== false).length * capacityAverageWidth : 0;
  const indicatorIds = capacities.flatMap(capacity => capacity.indicatorIds);
  const fitCapacities = () => {
    const widths: Record<number, number> = {};
    for (const capacity of capacities) {
      for (const id of capacity.indicatorIds) widths[id] = Math.max(MIN_INDICATOR_WIDTH, measurements.indicators[id] ?? MIN_INDICATOR_WIDTH);
      const currentWidth = capacity.indicatorIds.reduce((sum, id) => sum + widths[id], 0)
        + (showCapacityAverages && capacity.showAverage !== false ? capacityAverageWidth : 0);
      const deficit = Math.max(0, (measurements.capacities[capacity.id] ?? 0) - currentWidth);
      if (capacity.indicatorIds.length && deficit) {
        for (const id of capacity.indicatorIds) widths[id] += deficit / capacity.indicatorIds.length;
      }
    }
    return widths;
  };
  const minimumIndicators = fitCapacities();
  const indicatorWidths = { ...minimumIndicators };
  const contentWidth = fixedWidth + averageColumnCount * averageWidth + capacityAverageTotal
    + indicatorIds.reduce((sum, id) => sum + indicatorWidths[id], 0);
  // With no indicators there is no flexible column to absorb spare space.
  const tableWidth = Math.ceil(indicatorIds.length ? Math.max(viewportWidth, contentWidth) : contentWidth);
  const extraPerIndicator = indicatorIds.length ? Math.max(0, tableWidth - contentWidth) / indicatorIds.length : 0;
  for (const id of indicatorIds) indicatorWidths[id] += extraPerIndicator;
  return { indicatorWidths, averageWidth, capacityAverageWidth, tableWidth };
}
