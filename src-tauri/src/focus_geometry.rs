// All monitor rectangles share one physical desktop coordinate system. Only
// dimensions and insets are scaled, never the origins of adjacent monitors.
#[derive(Clone, Copy, Debug)]
pub struct WorkArea {
    pub left: f64,
    pub top: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

pub fn placement(
    areas: &[WorkArea],
    desired: Option<(f64, f64)>,
    logical: (f64, f64),
) -> (i32, i32, u32, u32) {
    let (x, y) = desired.unwrap_or((0., 0.));
    let distance = |a: &WorkArea| {
        let dx = x - x.clamp(a.left, a.left + a.width);
        let dy = y - y.clamp(a.top, a.top + a.height);
        dx * dx + dy * dy
    };
    let a = if desired.is_none() {
        areas.first()
    } else {
        areas
            .iter()
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
    }
    .copied()
    .unwrap_or(WorkArea {
        left: 0.,
        top: 0.,
        width: 640.,
        height: 480.,
        scale: 1.,
    });
    let axis = |origin: f64, size: f64, span: f64, position: f64| {
        let pixels = (span * a.scale).round();
        let end = (origin + size - pixels).max(origin);
        let inset = (8. * a.scale).min((end - origin) / 2.);
        let value = if desired.is_some() {
            position
        } else {
            end - 16. * a.scale
        };
        (
            value.clamp(origin + inset, end - inset).round() as i32,
            pixels as u32,
        )
    };
    let (left, width) = axis(a.left, a.width, logical.0, x);
    let (top, height) = axis(a.top, a.height, logical.1, y);
    (left, top, width, height)
}

#[cfg(test)]
mod tests {
    use super::*;
    const MAIN: WorkArea = WorkArea {
        left: 0.,
        top: 0.,
        width: 1920.,
        height: 1032.,
        scale: 1.,
    };
    #[test]
    fn clears_taskbar_even_after_expansion() {
        assert_eq!(placement(&[MAIN], None, (296., 68.)), (1608, 948, 296, 68));
        assert_eq!(
            placement(&[MAIN], Some((1608., 948.)), (332., 214.)),
            (1580, 810, 332, 214)
        );
    }
    #[test]
    fn mixed_dpi_and_removed_display() {
        let other = WorkArea {
            left: -2560.,
            top: -80.,
            width: 2560.,
            height: 1360.,
            scale: 1.75,
        };
        let position = Some((-2012., 32.));
        assert_eq!(
            placement(&[MAIN, other], position, (296., 68.)),
            (-2012, 32, 518, 119)
        );
        assert_eq!(placement(&[MAIN], position, (296., 68.)), (8, 32, 296, 68));
    }
}
