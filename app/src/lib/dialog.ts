// Penampung antrean dialog: Alert.alert diarahkan ke sini, ditampilkan oleh <AppDialog /> (tampilan putih rapi).
export interface DialogButton {
  text?: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: (value?: string) => void;
}
export interface DialogSpec {
  title: string;
  message?: string;
  buttons: DialogButton[];
  cancelable: boolean;
  onDismiss?: () => void;
}

let queue: DialogSpec[] = [];
let listener: ((cur: DialogSpec | null) => void) | null = null;
let current: DialogSpec | null = null;

export function dialogHostReady() {
  return listener != null;
}

export function subscribeDialog(fn: (cur: DialogSpec | null) => void) {
  listener = fn;
  fn(current);
  return () => {
    if (listener === fn) listener = null;
  };
}

function pump() {
  if (current || !queue.length) return;
  current = queue.shift() ?? null;
  listener?.(current);
}

export function showDialog(spec: DialogSpec) {
  queue.push(spec);
  pump();
}

/** Dipanggil komponen setelah dialog ditutup */
export function closeDialog() {
  current = null;
  listener?.(null);
  setTimeout(pump, 120);
}
