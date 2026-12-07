// The Google Sheets mark: the green page with a folded corner and a white table.
export default function GoogleSheetsLogo({ size = 32, title = "Google Sheets" }) {
  return (
    <svg width={size * 0.75} height={size} viewBox="0 0 48 64" role="img" aria-label={title} focusable="false">
      <path d="M30 0H5a5 5 0 0 0-5 5v54a5 5 0 0 0 5 5h38a5 5 0 0 0 5-5V18L30 0z" fill="#0F9D58" />
      <path d="M30 0v13a5 5 0 0 0 5 5h13L30 0z" fill="#87CEAC" />
      <path d="M35 18l13 13V18H35z" fill="#0B8043" opacity=".35" />
      <path d="M11 30h26v23H11V30zm3 3v4h8.5v-4H14zm11.5 0v4H34v-4h-8.5zM14 40v3.5h8.5V40H14zm11.5 0v3.5H34V40h-8.5zM14 46.5V50h8.5v-3.5H14zm11.5 0V50H34v-3.5h-8.5z" fill="#F1F1F1" fillRule="evenodd" />
    </svg>
  );
}
