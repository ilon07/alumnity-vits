import { Component, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent } from '@ionic/angular/standalone';
import QRCodeStyling from 'qr-code-styling';
import { AuthService } from '../../../core/repositories/auth.service';
import { RegistrationsService } from '../../../core/repositories/registrations.service';
import { TeamsService } from '../../../core/repositories/teams.service';
import { MyTicket } from '../../../core/models';
import { createTicketQrPayload } from '../../../shared/utils/qr-payload';
import { DateLabelPipe, TimeLabelPipe, FeeLabelPipe } from '../../../shared/pipes/format.pipes';

@Component({
  selector: 'app-ticket',
  standalone: true,
  imports: [IonContent, RouterLink, DateLabelPipe, TimeLabelPipe, FeeLabelPipe],
  templateUrl: './ticket.page.html',
  styleUrl: './ticket.page.scss',
})
export class TicketPage {
  private readonly UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  auth = inject(AuthService);
  private registrations = inject(RegistrationsService);
  private teams = inject(TeamsService);
  private destroyRef = inject(DestroyRef);
  private ticketPublicId = inject(ActivatedRoute).snapshot.paramMap.get('ticketId') ?? '';
  private qrObjectUrl: string | null = null;
  private qrRawBlob: Blob | null = null;

  ticket = signal<MyTicket | null>(null);
  qr = signal('');
  teamName = signal('');
  qrPending = signal(false);

  constructor() {
    this.destroyRef.onDestroy(() => this.revokeQrUrl());
    void this.load();
  }

  private async load() {
    if (!this.UUID_RE.test(this.ticketPublicId)) return;
    const tickets = await this.registrations.myTickets();
    const t = tickets.find((x) => x.public_id === this.ticketPublicId) ?? null;
    this.ticket.set(t);
    if (t) {
      let teamName = '';
      if (t.event.team_enabled) {
        const team = await this.teams.getMyTeam(t.event_id);
        if (!team) {
          this.qrPending.set(true);
          return;
        }
        teamName = team.name;
      }

      this.teamName.set(teamName);
      const qrData = teamName
        ? createTicketQrPayload(t.qr_token, teamName)
        : t.qr_token;
      const qrCode = new QRCodeStyling({
        width: 1200,
        height: 1200,
        data: qrData,
        image: 'assets/qr-logo.jpg',
        margin: 40,
        qrOptions: {
          errorCorrectionLevel: 'H',
        },
        dotsOptions: {
          type: 'rounded',
          color: '#0f172a',
        },
        cornersSquareOptions: {
          type: 'extra-rounded',
          color: '#0f172a',
        },
        cornersDotOptions: {
          type: 'dot',
          color: '#d66602',
        },
        imageOptions: {
          imageSize: 0.55,
          hideBackgroundDots: true,
          margin: 6,
        },
        backgroundOptions: {
          color: '#FFFFFF',
        },
      });

      const rawData = await qrCode.getRawData('png');
      if (!(rawData instanceof Blob)) {
        throw new Error('QR code generation did not return a PNG image.');
      }

      this.qrRawBlob = rawData;
      this.revokeQrUrl();
      this.qrObjectUrl = URL.createObjectURL(rawData);
      this.qr.set(this.qrObjectUrl);
    }
  }

  private ticketCode(t: MyTicket): string {
    return t.public_id
      ? `VITS-${t.public_id.slice(0, 8).toUpperCase()}`
      : `VITS-${t.id.toString().padStart(4, '0')}`;
  }

  private async addLabelToQr(blob: Blob, eventName: string, label: string): Promise<Blob> {
    const imgUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load QR image.'));
        el.src = imgUrl;
      });
      const headerHeight = 110;
      const labelHeight = 110;
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height + headerHeight + labelHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return blob;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Event name at top
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 50px Manrope, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(eventName, canvas.width / 2, headerHeight / 2 + 8, canvas.width - 80);

      // QR image in middle
      ctx.drawImage(img, 0, headerHeight);

      // Ticket ID at bottom
      ctx.font = 'bold 54px Manrope, sans-serif';
      ctx.fillText(label, canvas.width / 2, headerHeight + img.height + labelHeight / 2 - 8);
      return await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b ?? blob), 'image/png'),
      );
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  private revokeQrUrl() {
    if (this.qrObjectUrl) {
      URL.revokeObjectURL(this.qrObjectUrl);
      this.qrObjectUrl = null;
    }
  }

  async download() {
    const t = this.ticket();
    if (!t || !this.qrRawBlob) return;
    const labeledBlob = await this.addLabelToQr(this.qrRawBlob, t.event.name, this.ticketCode(t));
    const url = URL.createObjectURL(labeledBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.ticketCode(t)}.png`;
    a.click();
    URL.revokeObjectURL(url);
  }
}