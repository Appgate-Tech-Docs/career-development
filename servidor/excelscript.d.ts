// Declaración mínima de ExcelScript con SOLO lo que usa motor.ts, para
// compilarlo y probarlo fuera de Excel. Si motor.ts empieza a usar otra parte
// de la API, hay que declararla acá con la misma firma que la oficial:
// https://learn.microsoft.com/javascript/api/office-scripts/excelscript
declare namespace ExcelScript {
  interface Range {
    getValues(): (string | number | boolean)[][];
    getCell(row: number, column: number): Range;
    setValue(value: string | number | boolean): void;
    setValues(values: (string | number | boolean)[][]): void;
  }
  interface Table {
    getHeaderRowRange(): Range;
    /** La tabla entera: cabecera, filas y fila de totales si la hay. */
    getRange(): Range;
    getRangeBetweenHeaderAndTotal(): Range;
    getRowCount(): number;
    addRows(index?: number, values?: (string | number | boolean)[][]): void;
    /** -1 la agrega al final; sin valores, queda vacía. */
    addColumn(index?: number, values?: (string | number | boolean)[] | null, name?: string): void;
    setName(name: string): void;
    /** Borra `count` filas desde `index` (0 = la primera fila de datos). Lo usa limpiar-pruebas.ts. */
    deleteRowsAt(index: number, count?: number): void;
  }
  interface Worksheet {
    getRangeByIndexes(startRow: number, startColumn: number, rowCount: number, columnCount: number): Range;
    /** Borra la hoja. Lo usa limpiar-pruebas.ts. */
    delete(): void;
  }
  interface Workbook {
    getTable(key: string): Table | undefined;
    getWorksheet(name: string): Worksheet | undefined;
    addWorksheet(name?: string): Worksheet;
    addTable(address: Range | string, hasHeaders: boolean): Table;
  }
}
