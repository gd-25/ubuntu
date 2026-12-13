-- The night is now recorded relative to the bedroom (the exact position
-- comes from the bed): new "half and half" choice. The old values
-- stay valid for nights already recorded (on_bed is legacy).
alter table public.nights drop constraint nights_location_check;
alter table public.nights add constraint nights_location_check
  check (location in ('outside_room', 'in_room', 'on_bed', 'half_half'));
