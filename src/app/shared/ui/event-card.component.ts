import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EventWithAvailability } from '../../core/models';
import { DateLabelPipe, FeeLabelPipe, EventThemePipe } from '../pipes/format.pipes';

@Component({
  selector: 'app-event-card',
  standalone: true,
  imports: [RouterLink, DateLabelPipe, FeeLabelPipe, EventThemePipe],
  template: `
    <article class="card event-card">
            <div class="event-cover"
           [class.has-image]="event().banner_url"
           [class.green]="(event().id | eventTheme) === 'green'"
           [class.sky]="(event().id | eventTheme) === 'sky'"
           [attr.aria-label]="event().name">
        
        @if (event().banner_url) {
          <img [src]="event().banner_url" alt="" 
               style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; z-index: 0;" />
        }

        <span class="pill" style="position: relative; z-index: 1;"
              [class.green]="(event().id | eventTheme) === 'green'">
          {{ event().event_date | dateLabel }}
        </span>
      </div>
      <div class="event-content">
        <h2 class="event-title">{{ event().name }}</h2>
        <div class="event-meta">
          <span>⌖ {{ event().venue }}</span>
          <span>
            @if (event().available === 0) { Fully booked }
            @else if (event().available == null) { Unlimited slots }
            @else { {{ event().available }} slots left }
          </span>
          @if (event().team_enabled) {
            <span>
              ◎ Team limit:
              {{ event().team_limit == null ? 'Unlimited' : 'Up to ' + event().team_limit + ' members' }}
            </span>
          }
        </div>
        <div class="event-bottom">
          <span class="price">{{ event().price | feeLabel }}</span>
          <a class="btn primary" [routerLink]="[linkPrefix(), event().public_id ?? event().id]">View event</a>
        </div>
      </div>
    </article>
  `,
  styles: [`:host { display: block; }`],
})
export class EventCardComponent {
  event = input.required<EventWithAvailability>();
  linkPrefix = input<string>('/tabs/events');
}