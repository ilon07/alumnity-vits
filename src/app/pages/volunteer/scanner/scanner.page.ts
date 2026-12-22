import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent, ToastController } from '@ionic/angular/standalone';
import { Capacitor } from '@capacitor/core';
import { BarcodeScanner, BarcodeFormat } from '@capacitor-mlkit/barcode-scanning';
import { Html5Qrcode } from 'html5-qrcode';
import { AuthService } from '../../../core/repositories/auth.service';
import { EventsService } from '../../../core/repositories/events.service';
import { RegistrationsService } from '../../../core/repositories/registrations.service';
import { CheckInService } from '../../../core/repositories/checkin.service';
import { extractQrToken } from '../../../shared/utils/qr-payload';
import { OnlineStatusService } from '../../../core/online-status.service';
import { Attendee, EventItem, PendingCheckIn } from '../../../core/models';
import { DateLabelPipe, FeeLabelPipe } from '../../../shared/pipes/format.pipes';

@Component({
  selector: 'app-volunteer-scanner',
  standalone: true,
  imports: [IonContent, RouterLink, DateLabelPipe, FeeLabelPipe],
  templateUrl: './scanner.page.html',
  styleUrl: './scanner.page.scss',
})
export class VolunteerScannerPage implements OnDestroy {
  private route = inject(ActivatedRoute);
  auth = inject(AuthService);
  private events = inject(EventsService);
  private registrations = inject(RegistrationsService);
  checkIn = inject(CheckInService);
  net = inject(OnlineStatusService);
  private toastCtrl = inject(ToastController);

  id = signal(0);
  ev = signal<EventItem | null>(null);
  attendees = signal<Attendee[]>([]);
  search = signal('');
  offlineCachedOnly = signal(false);
  processingId = signal<number | null>(null);
  isScanning = signal(false);

  // true on a real device (Android/iOS), false in `ionic serve`
  isNative = false;
  private webScanner: Html5Qrcode | null = null;
  private handledScan = false;

  list = computed(() => {
    const q = this.search().toLowerCase().trim();
    return this.attendees().filter((a) =>
      !q || (a.first_name + ' ' + a.last_name).toLowerCase().includes(q));
  });

  constructor() { void this.init(); }

  private async init() {
    const n = Number(this.route.snapshot.paramMap.get('id'));
    if (!n || Number.isNaN(n)) return;
    this.id.set(n);
    await this.auth.ready();
    try { this.ev.set(await this.events.get(n)); } catch { /* offline: no event data */ }
    await this.loadAttendees();
  }

  private async loadAttendees() {
    if (!this.net.online()) {
      const cached = await this.checkIn.getCachedAttendeeList(this.id());
      this.attendees.set(cached ?? []);
      this.offlineCachedOnly.set(!!cached);
      return;
    }

    try {
      const fresh = await this.registrations.listForEvent(this.id());
      await this.checkIn.cacheAttendeeList(this.id(), fresh);
      this.attendees.set(fresh);
      this.offlineCachedOnly.set(false);
    } catch {
      const cached = await this.checkIn.getCachedAttendeeList(this.id());
      this.attendees.set(cached ?? []);
    }
  }

  async refreshList() {
    if (!this.net.online()) { await this.toast("You're offline."); return; }
    await this.loadAttendees();
    await this.toast('Attendee list refreshed.');
  }

  // --- CAMERA LOGIC ---
  async startScan() {
    if (this.isScanning()) return;
    this.isScanning.set(true);

    try {
      if (this.isNative) {
        await this.scanNative();
      } else {
        await this.scanWeb();
      }
    } catch (e) {
  const msg = String((e as any)?.message ?? e).toLowerCase();
  const cancelled = msg.includes('cancel');

  if (!cancelled) {
    console.error('Scan error:', e);
    await this.toast('Camera failed to open. Use manual entry.');
  }
  await this.stopWebScan();
}
  }

  // Android / iOS (Capacitor ML Kit)
  private async scanNative() {
    try {
      const permission = await BarcodeScanner.requestPermissions();
      if (permission.camera !== 'granted') {
        await this.toast('Camera permission denied. Use manual entry.');
        return;
      }
      const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.QrCode] });
      if (barcodes.length > 0) {
        await this.manualLookup(barcodes[0].rawValue);
      }
    } finally {
      this.isScanning.set(false);
    }
  }

  // Browser (ionic serve) using html5-qrcode
  private async scanWeb() {
    this.handledScan = false;

    // Wait one tick so #qr-reader becomes visible before the camera starts
    await new Promise((resolve) => setTimeout(resolve, 50));

    this.webScanner = new Html5Qrcode('qr-reader');
    await this.webScanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 250, height: 250 } },
      async (decodedText) => {
        if (this.handledScan) return; // avoid firing twice
        this.handledScan = true;
        await this.stopWebScan();
        await this.manualLookup(decodedText);
      },
      () => { /* ignore per-frame "no QR found" errors */ },
    );
  }

  async stopWebScan() {
    try {
      if (this.webScanner?.isScanning) await this.webScanner.stop();
      this.webScanner?.clear();
    } catch { /* already stopped */ }
    this.webScanner = null;
    this.isScanning.set(false);
  }

  // Ionic hook: stop camera when leaving the page (pages are cached)
  ionViewWillLeave() { void this.stopWebScan(); }

  ngOnDestroy() { void this.stopWebScan(); }

  // --- LOOKUP LOGIC ---
  async manualLookup(code: string) {
    const token = extractQrToken(code);
    const cleanCode = token.toUpperCase();
    if (!cleanCode) return;

    const attendee = this.attendees().find((a) => {
      const publicCode = a.public_id ? `VITS-${a.public_id.slice(0, 8).toUpperCase()}` : '';
      const formattedId = `VITS-${a.registration_id.toString().padStart(5, '0')}`;
      return a.qr_token === token ||
             (publicCode !== '' && publicCode === cleanCode) ||
             formattedId === cleanCode ||
             a.registration_id.toString() === cleanCode;
    });

    if (!attendee) {
      await this.toast('Invalid ticket code or UUID.');
      return;
    }
    if (attendee.attendee_status === 'checked_in') {
      await this.toast(`${attendee.first_name} is already checked in.`);
      return;
    }
    if (attendee.attendee_status === 'cancelled') {
      await this.toast(`${attendee.first_name}'s ticket is cancelled.`);
      return;
    }

    await this.checkInNow(attendee);
  }

  async checkInNow(a: Attendee) {
    if (this.processingId() !== null) return;
    this.processingId.set(a.registration_id);

    const item: PendingCheckIn = {
      client_id: crypto.randomUUID(),
      registration_id: a.registration_id,
      device_time: new Date().toISOString(),
      is_offline: !this.net.online(),
    };

    try {
      await this.checkIn.enqueue(item);

      // Optimistic UI update: auto-mark as paid if they were unpaid
      this.attendees.update(list => list.map(x =>
        x.registration_id === a.registration_id
          ? {
              ...x,
              attendee_status: 'checked_in',
              payment_status: x.payment_status === 'unpaid' ? 'paid' : x.payment_status
            }
          : x
      ));

      if (this.net.online()) {
        await this.checkIn.sync();
        await this.toast(`${a.first_name} checked in.`);
        await this.loadAttendees();
      } else {
        await this.toast(`${a.first_name} queued for sync.`);
        await this.checkIn.cacheAttendeeList(this.id(), this.attendees());
      }
    } catch (e) {
      await this.toast((e as Error).message);
      await this.loadAttendees();
    } finally {
      this.processingId.set(null);
    }
  }

  statusLabel(s: Attendee['attendee_status']): string {
    return s === 'checked_in' ? 'Checked-in' : s === 'cancelled' ? 'Cancelled' : 'Not checked-in';
  }

  private async toast(message: string) {
    const t = await this.toastCtrl.create({ message, duration: 2500, position: 'bottom' });
    await t.present();
  }
}