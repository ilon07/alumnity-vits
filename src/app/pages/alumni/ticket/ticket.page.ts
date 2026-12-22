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
        margin: 10,
        qrOptions: {
          errorCorrectionLevel: 'H',
        },
        dotsOptions: {
          type: 'extra-rounded',
          gradient: {
            type: 'radial',
            colorStops: [
              { offset: 0, color: '#d66602' },
              { offset: 1, color: '#b25a0b' },
            ],
          },
        },
        cornersSquareOptions: {
          type: 'extra-rounded',
          gradient: {
            type: 'radial',
            colorStops: [
              { offset: 0, color: '#d66602' },
              { offset: 1, color: '#b25a0b' },
            ],
          },
        },
        cornersDotOptions: {
          type: 'dot',
          gradient: {
            type: 'radial',
            colorStops: [
              { offset: 0, color: '#d66602' },
              { offset: 1, color: '#b25a0b' },
            ],
          },
        },
        imageOptions: {
          imageSize: 1,
          hideBackgroundDots: true,
          margin: 3,
        },
        backgroundOptions: {
          color: '#FFFFFF',
        },
      });

      const rawData = await qrCode.getRawData('png');
      if (!(rawData instanceof Blob)) {
        throw new Error('QR code generation did not return a PNG image.');
      }

      this.revokeQrUrl();
      this.qrObjectUrl = URL.createObjectURL(rawData);
      this.qr.set(this.qrObjectUrl);
    }
  }

  private revokeQrUrl() {
    if (this.qrObjectUrl) {
      URL.revokeObjectURL(this.qrObjectUrl);
      this.qrObjectUrl = null;
    }
  }

  download() {
    const t = this.ticket();
    const url = this.qr();
    if (!t || !url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `ticket-${t.id}.png`;
    a.click();
  }
}