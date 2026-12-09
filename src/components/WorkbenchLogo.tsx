import { AVATAR_SET_PREFIX, STUDIO_SKINS, type StudioSkin } from '../../shared/types';

export function getWorkbenchLogoUrl(skin: StudioSkin): string {
  return import.meta.env.BASE_URL + AVATAR_SET_PREFIX[STUDIO_SKINS[skin].avatarSet].slice(1) + 'logo.png';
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
