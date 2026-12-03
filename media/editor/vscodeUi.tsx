import {
	arrow as arrowMiddleware,
	autoUpdate,
	flip,
	hide as hideMiddleware,
	shift,
	useFloating,
	type VirtualElement,
} from "@floating-ui/react-dom";
import Close from "@vscode/codicons/src/icons/close.svg";
import React, { KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { useGlobalHandler, useUniqueId } from "./hooks";
import { strings } from "./strings";
import { clsx, throwOnUndefinedAccessInDev } from "./util";
import _style from "./vscodeUi.css";

const style = throwOnUndefinedAccessInDev(_style);

export const VsTextFieldGroup = React.forwardRef<
	HTMLInputElement,
	{
		buttons: number;
		outerClassName?: string;
		error?: string;
	} & React.InputHTMLAttributes<HTMLInputElement>
>(({ buttons, children, outerClassName, ...props }, ref) => (
	<div className={clsx(outerClassName, style.vsTextFieldGroupInner)}>
		<VsTextField
			{...props}
			ref={ref}
			style={{ paddingRight: buttons * (iconButtonMargin + iconButtonSize) }}
		/>
		<div className={style.vsTextFieldGroupButtons}>{children}</div>
	</div>
));

export const VsTextField = React.forwardRef<
	HTMLInputElement,
	{ error?: string } & React.InputHTMLAttributes<HTMLInputElement>
>(({ error, className, ...props }, ref) => {
	const errorId = useUniqueId("text-field-error-");
	return (
		<div className={style.textFieldWrapper}>
			<input
				{...props}
				ref={ref}
				aria-invalid={!!error || undefined}
				aria-describedby={error ? errorId : undefined}
				className={clsx(className, style.vsTextFieldInner, !!error && style.vsTextFieldError)}
			/>
			{error && (
				<div id={errorId} className={style.vsTextFieldErrorMessage}>
					{error}
				</div>
			)}
		</div>
	);
});

export const VsSelect: React.FC<React.SelectHTMLAttributes<HTMLSelectElement>> = ({
	className,
	...props
}) => <select {...props} className={clsx(className, style.vsSelect)} />;

export const VsProgressIndicator: React.FC = () => <div className={style.vsProgressIndicator} />;

export const iconButtonSize = 22;
const iconButtonMargin = 3;

export const VsButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement>> = ({
	children,
	...props
}) => (
	<button className={style.vsButton} {...props}>
		{children}
	</button>
);

const VsIconButtonInner = React.forwardRef<
	HTMLButtonElement,
	React.ButtonHTMLAttributes<HTMLButtonElement>
>((props, ref) => (
	<button {...props} className={clsx(props.className, style.vsIconButtonInner)} ref={ref}>
		{props.children}
	</button>
));

export const VsIconButton = React.forwardRef<
	HTMLButtonElement,
	{ title: string } & React.ButtonHTMLAttributes<HTMLButtonElement>
>((props, ref) => (
	<VsIconButtonInner ref={ref} role="button" {...props} aria-label={props.title} />
));

export const VsIconCheckbox: React.FC<
	React.PropsWithChildren<{
		checked: boolean;
		title: string;
		onToggle: (checked: boolean) => void;
	}>
> = ({ checked, title, onToggle, children }) => (
	<VsIconButton
		role="checkbox"
		title={title}
		aria-checked={checked}
		onClick={() => onToggle(!checked)}
	>
		{children}
	</VsIconButton>
);

export interface IPopoverProps {
	anchor: Element | VirtualElement | null;
	children?: React.ReactNode;
	className?: string;
	focusable?: boolean;
	visible: boolean;
	hide: () => void;
	onClickOutside?: () => void;
	role?: string;
	"aria-label"?: string;
	arrow?: { className: string; size: number };
}

const PopoverArrow: React.FC<{ size: number } & React.SVGProps<SVGSVGElement>> = ({
	size: h,
	...props
}) => {
	const w = h * 1.5;
	return (
		<svg height={h} width={w} {...props}>
			<polygon points={`${w / 2},0 ${w},${h} 0,${h}`} />
			<polygon points={`${w / 2},1 ${w - 1},${h} 1,${h}`} />
		</svg>
	);
};

export const Popover: React.FC<IPopoverProps> = ({
	anchor,
	visible,
	className,
	children,
	focusable = true,
	arrow,
	hide,
	...props
}) => {
	const [arrowElement, setArrowElement] = useState<HTMLElement | null>(null);
	// Bottom placement, flipping and shifting to stay in view, plus the arrow when requested.
	const { refs, elements, floatingStyles, middlewareData } = useFloating({
		elements: { reference: anchor },
		placement: "bottom",
		whileElementsMounted: autoUpdate,
		middleware: [
			flip(),
			shift(),
			arrow && arrowMiddleware({ element: arrowElement }),
			hideMiddleware(),
		],
	});
	const floatingElement = elements.floating;
	// Don't show the popover while its anchor is out of view or no longer in the
	// document, e.g. after the hovered byte is scrolled away; it would otherwise
	// be positioned at the corner of the window and cover the bytes.
	const isShown =
		visible &&
		!middlewareData.hide?.referenceHidden &&
		!(anchor instanceof Element && !anchor.isConnected);
	useEffect(() => {
		if (visible && focusable) {
			floatingElement?.focus();
		}
	}, [visible]);

	// When the popover hides with focus in it, such as after pressing Escape
	// or a button that closes it, focus goes back to what it was opened from.
	const hasFocus = useRef(false);
	const returnFocusTo = useRef(anchor);
	useLayoutEffect(() => {
		if (visible) {
			returnFocusTo.current = anchor;
		} else if (hasFocus.current) {
			hasFocus.current = false;
			const target = returnFocusTo.current;
			if (target instanceof HTMLElement && target.isConnected) {
				target.focus();
			}
		}
	}, [visible, anchor]);

	const onKeyDown = (evt: React.KeyboardEvent) => {
		if (focusable && evt.key === "Escape") {
			evt.preventDefault();
			evt.stopPropagation();
			hide();
		}
	};

	useGlobalHandler<MouseEvent>(
		"mousedown",
		evt => {
			if (evt.target instanceof Element && !floatingElement?.contains(evt.target)) {
				hide();
			}
		},
		[hide, floatingElement],
	);

	return ReactDOM.createPortal(
		<div
			ref={refs.setFloating}
			aria-hidden={!isShown}
			// Hidden popovers stay in the document, so keep their controls out of the tab order.
			inert={!isShown}
			className={clsx(style.popover, !isShown && style.popoverHidden)}
			style={floatingStyles}
			tabIndex={-1}
			role="region"
			onFocus={() => (hasFocus.current = true)}
			onBlur={evt => {
				if (!evt.currentTarget.contains(evt.relatedTarget)) {
					hasFocus.current = false;
				}
			}}
			onKeyDown={onKeyDown}
			{...props}
		>
			<div className={className} style={arrow && { margin: arrow.size - 1 }}>
				{children}
			</div>
			{arrow && (
				<div
					ref={setArrowElement}
					className={arrow.className}
					style={{ left: middlewareData.arrow?.x, top: middlewareData.arrow?.y }}
				>
					<PopoverArrow size={arrow.size} />
				</div>
			)}
		</div>,
		document.body,
	);
};

const tooltipArrow = { size: 8, className: style.tooltipArrow };

export const tooltipArrowSize = tooltipArrow.size;

export const VsTooltipPopover: React.FC<IPopoverProps> = props => {
	useGlobalHandler<KeyboardEvent>(
		"keydown",
		evt => {
			if (evt.key === "Escape") {
				props.hide();
			}
		},
		[props.hide],
	);

	return (
		<Popover
			{...props}
			className={clsx(props.className, style.tooltipPopover)}
			role="tooltip"
			focusable={false}
			arrow={tooltipArrow}
		>
			{props.children}
		</Popover>
	);
};

export const VsWidgetPopover: React.FC<IPopoverProps> = props => (
	<Popover
		role="dialog"
		{...props}
		className={clsx(props.className, style.tooltipPopover, style.widgetPopover)}
	>
		<VsIconButton title={strings.close} onClick={props.hide} className={style.widgetPopoverCloser}>
			<Close />
		</VsIconButton>
		{props.children}
	</Popover>
);
