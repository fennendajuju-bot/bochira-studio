import type { StudioSkin } from '../../shared/types';

export function getWorkbenchLogoUrl(skin: StudioSkin): string {
  return import.meta.env.BASE_URL + (skin === 'edgy' ? 'avatars/app-icon-edgy.png' : 'avatars/retro/app-icon.png');
}

export function WorkbenchLogo({ className, skin = 'standard' }: { className: string; skin?: StudioSkin }) {
  return (
    <img
      src={getWorkbenchLogoUrl(skin)}
      alt="BochiraStudio"
      className={`block shrink-0 object-contain select-none ${className}`}
      draggable={false}
    />
  );
}
