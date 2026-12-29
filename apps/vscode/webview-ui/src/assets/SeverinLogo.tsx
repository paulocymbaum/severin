/**
 * Severin bolt logo (brand cyan). Replaces the upstream Cline robot mark
 * in user-facing surfaces. Gradient variant mirrors the wordmark treatment.
 */
export function SeverinLogo({ className }: { className?: string }) {
	return (
		<svg
			aria-label="Severin"
			className={className}
			fill="none"
			height="24"
			role="img"
			viewBox="0 0 24 24"
			width="24"
			xmlns="http://www.w3.org/2000/svg">
			<defs>
				<linearGradient gradientUnits="userSpaceOnUse" id="severin-bolt-gradient" x1="4" x2="20" y1="2" y2="22">
					<stop stopColor="#22D3EE" />
					<stop offset="1" stopColor="#8B5CF6" />
				</linearGradient>
			</defs>
			<path d="M13.2 1.8 4.6 13.4h5.7L8.9 22.2l10.5-12.7h-6.8l.6-7.7Z" fill="url(#severin-bolt-gradient)" />
		</svg>
	)
}
