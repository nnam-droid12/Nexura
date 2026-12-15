/**
 * Example import files: Brightwell Castings, a fictional aluminium foundry. A different supplier,
 * process, customer and defect from the Kelbrook demo, so the import can be tried end to end.
 * Dates are written relative to `now`, as an ERP export taken today would be.
 */
const H = 3_600_000;
const D = 24 * H;

export const EXAMPLE_COMPLAINT = {
  subject: 'Porosity in gearbox housings NV-2204, Gothenburg Powertrain',
  body: [
    'Hello,',
    '',
    'At Gothenburg Powertrain we found 25 porous housings on part NV-2204 during leak testing. The boxes are marked lot G5107.',
    'We have 180 good housings left and our line uses 360 per day.',
    '',
    'Regards,',
    'Norvik Auto supplier quality',
  ].join('\n'),
};

export function exampleRegisterCsv(now: Date = new Date()): { name: string; text: string }[] {
  const at = (days: number, hours = 0) => new Date(now.getTime() + days * D + hours * H).toISOString().slice(0, 16) + 'Z';
  const csv = (rows: (string | number)[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n';
  return [
    { name: 'customers.csv', text: csv([
      ['customer_id', 'name', 'plants', 'email_domains', 'containment_hours', 'interim_working_days', 'final_days', 'ppm_green_max', 'ppm_yellow_max', 'ppm_window_days', 'complaint_fee', 'line_stop_cost_per_minute'],
      ['norvik', 'Norvik Auto', 'Gothenburg Powertrain; Trollhattan Assembly', 'norvikauto.example', 48, 10, 45, 40, 120, 90, 500, 620],
    ]) },
    { name: 'parts.csv', text: csv([
      ['part_no', 'name', 'customer_id', 'customer_part_no', 'line', 'tool', 'safety', 'unit_cost'],
      ['GH-300', 'Gearbox housing', 'norvik', 'NV-2204', 'Die Cast Cell 2', 'M-300', 'no', 18.4],
      ['PC-118', 'Pump cover', 'norvik', 'NV-3310', 'Die Cast Cell 2', 'M-118', 'no', 7.25],
    ]) },
    { name: 'lots.csv', text: csv([
      ['lot_no', 'part_no', 'line', 'tool', 'produced_at', 'qty', 'material_lots', 'status'],
      ['G5101', 'GH-300', 'Die Cast Cell 2', 'M-300', at(-12), 900, 'AL-7701', 'released'],
      ['G5107', 'GH-300', 'Die Cast Cell 2', 'M-300', at(-6), 900, 'AL-7719', 'released'],
      ['P2040', 'PC-118', 'Die Cast Cell 2', 'M-118', at(-5), 1500, 'AL-7719; AL-7720', 'released'],
      ['G5115', 'GH-300', 'Die Cast Cell 2', 'M-300', at(-2), 900, 'AL-7733', 'released'],
    ]) },
    { name: 'shipments.csv', text: csv([
      ['asn', 'lot_no', 'qty', 'customer_id', 'plant', 'shipped_at', 'status', 'eta'],
      ['BW-8801', 'G5101', 900, 'norvik', 'Gothenburg Powertrain', at(-9), 'delivered', ''],
      ['BW-8812', 'G5107', 600, 'norvik', 'Gothenburg Powertrain', at(-3), 'delivered', ''],
      ['BW-8820', 'G5107', 300, 'norvik', 'Gothenburg Powertrain', at(-1), 'in_transit', at(1)],
      ['BW-8820', 'P2040', 800, 'norvik', 'Gothenburg Powertrain', at(-1), 'in_transit', at(1)],
      ['BW-8700', 'G4980', 42000, 'norvik', 'Trollhattan Assembly', at(-40), 'delivered', ''],
    ]) },
    { name: 'stock.csv', text: csv([
      ['location', 'lot_no', 'qty'],
      ['Brightwell Finished Goods', 'P2040', 700],
      ['Brightwell Finished Goods', 'G5115', 900],
    ]) },
  ];
}
